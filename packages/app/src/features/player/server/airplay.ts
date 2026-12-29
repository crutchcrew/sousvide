import { invariant } from '@crutchcrew/invariant'
import type { APIContext, APIRoute } from 'astro'

import { airplayPath } from '#/server/airplay-master'
import { AIRPLAY_NAMES, type AirplayClaims, type AirplayName } from '#/server/auth/airplay-urls'
import { airplayUrls } from '#/server/auth/token-service'
import { route } from '#/server/http'
import { logLimit } from '#/server/limit-log'
import { checkLimits, LIMITS, subjectGroup, subjectKey, tooManyRequests } from '#/server/limits'
import { upstreamFetch } from '#/server/upstream-fetch'
import { isVideoId } from '#/server/youtube'

import { HlsRewriteError, rewritePlaylist } from './hls-rewrite'
import { isMedia, matchTarget, proxyStreamSlot, relay } from './proxy'
import { fail } from './route-helpers'

const MAX_MASTER_BYTES = 2 * 1024 * 1024

/*
 * A media playlist lists every segment of the video, each with its own signed URL of about 1.2 KB.
 * Measured 2026-12-28: 3 MB for 3 h 47 min, so about 11 MB for 12 hours.
 */
const MAX_MEDIA_BYTES = 16 * 1024 * 1024

class PlaylistSizeError extends Error {
	public constructor(maxBytes: number) {
		super(`Playlist exceeds ${maxBytes} bytes`)
		this.name = 'PlaylistSizeError'
	}
}

function segmentContentType(name: AirplayName): string | undefined {
	switch (name) {
		case 'seg.ts': {
			return 'video/mp2t'
		}

		case 'seg.mp4': {
			return 'video/mp4'
		}

		case 'seg.m4s': {
			return 'video/iso.segment'
		}

		case 'master.m3u8':
		case 'media.m3u8':
		case 'seg.bin': {
			return undefined
		}

		default: {
			return undefined
		}
	}
}

function rangeHeaders(request: Request): Headers {
	const headers = new Headers()
	const range = request.headers.get('range')

	if (range !== null) {
		headers.set('range', range)
	}

	return headers
}

function allowedTarget(target: URL, name: AirplayName): boolean {
	if (!matchTarget(target)) {
		return false
	}

	if (name.startsWith('seg.')) {
		return isMedia(target)
	}

	const playlist = name === 'master.m3u8' ? 'hls_variant' : 'hls_playlist'

	return (
		target.hostname === 'manifest.googlevideo.com' &&
		target.pathname.startsWith(`/api/manifest/${playlist}/`)
	)
}

async function playlistResponse(
	request: Request,
	target: URL,
	{ videoId, exp, name, path }: AirplayClaims & { path: typeof airplayPath },
): Promise<Response> {
	const controller = new AbortController()
	const master = name === 'master.m3u8'

	try {
		const response = await upstreamFetch(target, {
			method: 'GET',
			headers: new Headers(),
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000), controller.signal]),
		})

		if (response.status !== 200) {
			// The target is a signed URL, so only the playlist's name goes in the log.
			invariant.warn('[airplay]', videoId, `${name}: upstream answered ${response.status}`)
			await response.body?.cancel()

			return new Response(null, { status: 502 })
		}

		const source = await readPlaylist(
			response,
			controller,
			master ? MAX_MASTER_BYTES : MAX_MEDIA_BYTES,
		)

		const text = rewritePlaylist(source, {
			videoId,
			exp,
			playlistUrl: target,
			kind: master ? 'master' : 'media',
			sign: airplayUrls.sign,
			path,
		})

		return new Response(request.method === 'HEAD' ? null : text, {
			headers: {
				'content-type': 'application/vnd.apple.mpegurl',
				'cache-control': 'no-store',
				'x-content-type-options': 'nosniff',
				'content-security-policy': "default-src 'none'; sandbox",
			},
		})
	} catch (error) {
		if (error instanceof HlsRewriteError || error instanceof PlaylistSizeError) {
			invariant.warn('[airplay]', videoId, name, error)
		}

		return new Response(null, { status: 502 })
	}
}

async function readPlaylist(
	response: Response,
	controller: AbortController,
	maxBytes: number,
): Promise<string> {
	const reader = response.body?.getReader()

	if (reader === undefined) {
		return ''
	}

	const decoder = new TextDecoder()
	let text = ''
	let size = 0

	try {
		for (;;) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- count each chunk before reading more
			const { done, value } = await reader.read()

			if (done) {
				return text + decoder.decode()
			}

			if (size + value.byteLength > maxBytes) {
				controller.abort()
				// oxlint-disable-next-line eslint/no-await-in-loop -- cancel before releasing the stream reader
				await reader.cancel()

				throw new PlaylistSizeError(maxBytes)
			}

			text += decoder.decode(value, { stream: true })
			size += value.byteLength
		}
	} finally {
		reader.releaseLock()
	}
}

/** Signed receiver requests need neither the browser's cookie nor its IP-bound ticket. */
export async function airplayRelayCore(
	{
		params,
		request,
		url,
		clientAddress,
	}: Pick<APIContext, 'params' | 'request' | 'url' | 'clientAddress'>,
	path: typeof airplayPath = airplayPath,
): Promise<Response> {
	const videoId = params.id
	const name = AIRPLAY_NAMES.find((candidate) => candidate === params.name)
	const upstream = url.searchParams.get('u')
	const signature = params.sig ?? ''

	if (
		!isVideoId(videoId) ||
		!/^\d{1,12}$/u.test(params.exp ?? '') ||
		!/^[\w-]{43}$/u.test(signature) ||
		name === undefined ||
		upstream === null ||
		!URL.canParse(upstream)
	) {
		return fail(400, { error: 'invalid' })
	}

	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return fail(405, { error: 'invalid' }, { allow: 'GET, HEAD' })
	}

	const exp = Number(params.exp)

	if (!airplayUrls.verify({ videoId, exp, name, upstream }, signature)) {
		return fail(401, { error: 'unauthenticated' })
	}

	const target = new URL(upstream)
	const segment = name.startsWith('seg.')

	if (!allowedTarget(target, name)) {
		return fail(404, { error: 'invalid' })
	}

	const subject = subjectKey(null, request, clientAddress)
	const group = subjectGroup(null, request, clientAddress)
	const retryAfter = checkLimits([`${subject}:airplay`, LIMITS.airplayRequests, group])

	if (retryAfter !== null) {
		logLimit('airplay-requests', subject, retryAfter)

		return tooManyRequests(retryAfter)
	}

	const release = proxyStreamSlot(subject, segment)

	if (release instanceof Response) {
		return release
	}

	if (segment) {
		return relay(request, target, rangeHeaders(request), undefined, release, subject, {
			mediaOnly: true,
			contentType: segmentContentType(name),
		})
	}

	try {
		return await playlistResponse(request, target, { videoId, exp, name, upstream, path })
	} finally {
		release?.()
	}
}

export const airplayRelay: APIRoute = route.public<APIContext>(async (ctx) => {
	const response = await airplayRelayCore(ctx)

	return response
})

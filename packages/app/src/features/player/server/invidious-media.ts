import { AIRPLAY_NAMES } from '#/server/auth/airplay-urls'
import { siteOrigin } from '#/server/csrf'
import { HttpError } from '#/server/http'
import { mediaRoute, type MediaContext } from '#/server/invidious/media-http'
import {
	hlsResourcePath,
	verifyDashManifest,
	verifyVideoplayback,
	videoplaybackUrl,
} from '#/server/invidious/media-urls'
import { checkLimits, LIMITS, subjectGroup, subjectKey, tooManyRequests } from '#/server/limits'
import { getVideoDocument } from '#/server/video-document'
import { requireDirectFormats } from '#/server/video.invidious'
import { isVideoId } from '#/server/youtube'

import { airplayRelayCore } from './airplay'
import { buildDirectMpd } from './direct-mpd'
import { isMedia, matchTarget, proxyStreamSlot, relay } from './proxy'

export const videoplayback = mediaRoute('open', async (ctx) => {
	const verified = verifyVideoplayback(ctx.url)

	if (!verified) {
		throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid media signature')
	}

	const { upstream, userId } = verified

	if (!matchTarget(upstream) || !isMedia(upstream)) {
		throw new HttpError(404, 'NOT_FOUND', 'Invalid media URL')
	}

	const user = userId === undefined ? null : { id: userId }
	const subject = subjectKey(user, ctx.request, ctx.clientAddress)
	const group = subjectGroup(user, ctx.request, ctx.clientAddress)
	const retry = checkLimits([`${subject}:proxy`, LIMITS.proxyRequests, group])

	if (retry !== null) {
		return tooManyRequests(retry)
	}

	const release = proxyStreamSlot(subject, true)

	if (release instanceof Response) {
		return release
	}

	const headers = new Headers()
	const range = ctx.request.headers.get('Range')

	if (range !== null) {
		headers.set('Range', range)
	}

	const response = await relay(ctx.request, upstream, headers, undefined, release, subject, {
		mediaOnly: true,
	})

	return response
})

async function dash(ctx: MediaContext): Promise<Response> {
	const { id } = ctx.params

	if (!isVideoId(id)) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid video id')
	}

	const doc = await getVideoDocument(id)

	if (doc.liveNow || doc.isPostLiveDvr) {
		throw new HttpError(404, 'NOT_FOUND', 'Use HLS for live videos')
	}

	requireDirectFormats(doc)

	const now = Math.floor(Date.now() / 1000)
	const origin = siteOrigin(ctx.request)

	const mpd = await buildDirectMpd(
		{
			success: true,
			status_code: 200,
			data: {
				...doc.player,
				playabilityStatus: {
					...doc.player.playabilityStatus,
					status: doc.player.playabilityStatus?.status ?? 'OK',
				},
				streamingData: {
					...doc.player.streamingData,
					formats: doc.player.streamingData?.formats ?? [],
					adaptiveFormats: doc.player.streamingData?.adaptiveFormats ?? [],
					expiresInSeconds: '21600',
				},
			},
		},
		{
			filterOtf: true,
			/* Caption selection is exposed separately; avoid signing timedtext as videoplayback. */
			includeCaptions: false,
			transform: (url) =>
				new URL(
					videoplaybackUrl(origin, {
						upstreamUrl: url.href,
						videoId: id,
						userId: ctx.locals.user?.id,
						now,
					}),
				),
		},
	)

	return new Response(mpd, {
		headers: { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'no-store' },
	})
}

export const bareDash = mediaRoute('instance', dash)

export const signedDash = mediaRoute('open', async (ctx) => {
	const { id = '', exp = '', sig = '' } = ctx.params

	if (!verifyDashManifest(id, Number(exp), sig)) {
		throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid media signature')
	}

	const response = await dash(ctx)

	return response
})

export const hls = mediaRoute('open', async (ctx) => {
	const [id, exp, sig, u64 = '', file] = (ctx.params.rest ?? '').split('/')
	const name = file === 'index.m3u8' ? 'master.m3u8' : AIRPLAY_NAMES.find((value) => value === file)

	if (!name || !/^[\w-]+$/u.test(u64)) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid HLS URL')
	}

	let upstream: string

	try {
		upstream = new TextDecoder().decode(Uint8Array.fromBase64(u64, { alphabet: 'base64url' }))
	} catch {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid HLS URL')
	}

	const url = new URL(ctx.url)
	url.search = new URLSearchParams({ u: upstream }).toString()

	const response = await airplayRelayCore(
		{ ...ctx, url, params: { id, exp, sig, name } },
		hlsResourcePath,
	)

	return response
})

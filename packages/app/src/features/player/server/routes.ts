import type { APIRoute } from 'astro'

import { readBounded } from '#/server/guard-body'
import { route } from '#/server/http'
import { subjectKey } from '#/server/limits'
import { needsSignIn } from '#/server/policy'
import { isVideoId } from '#/server/youtube'

import { exchangeLicense } from './license'
import { segmentUrl } from './live-vp9'
import { mintPoToken } from './po-token'
import { proxyStreamSlot, relay } from './proxy'
import { errorResponse, fail, NO_STORE, playerLimited } from './route-helpers'
import { reloadSabr } from './sabr'
import { ticketDenied } from './ticket-gate'

/*
 * The `/player/*` routes are the media protocol: they serve no user data, and the streams
 * themselves come with the watch document (`playback` in the API reference). Private mode needs a
 * signed-in user. In public mode an anonymous visitor needs the signed ticket that document or the
 * watch page handed out (the CSRF check in the middleware covers the POST routes).
 */

const MAX_BODY_BYTES = 64 * 1024

// oxlint-disable-next-line eslint/require-unicode-regexp
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/

/** `POST /player/<id>/po-token`: 204 when minting is available, so the client can reload its session. */
export const poToken: APIRoute = route.public(
	async ({ params, request, locals, clientAddress }) => {
		if (needsSignIn(locals.user)) {
			return fail(401, { error: 'unauthenticated' })
		}

		const caller = { request, user: locals.user, clientAddress }
		const videoId = params.id

		if (!isVideoId(videoId)) {
			return fail(400, { error: 'invalid' })
		}

		if (ticketDenied(caller, videoId)) {
			return fail(401, { error: 'unauthenticated' })
		}

		const limited = playerLimited(caller)

		if (limited) {
			return limited
		}

		try {
			await mintPoToken(videoId)

			return new Response(null, { status: 204, headers: NO_STORE })
		} catch {
			return fail(503, { error: 'upstream' })
		}
	},
)

/** `POST /player/<id>/sabr` with `{ reloadPlaybackContext }` (base64). */
// oxlint-disable-next-line eslint/func-style
export const sabrReload: APIRoute = async ({ params, request, locals, clientAddress }) => {
	if (needsSignIn(locals.user)) {
		return fail(401, { error: 'unauthenticated' })
	}

	const caller = { request, user: locals.user, clientAddress }
	const videoId = params.id

	if (!isVideoId(videoId)) {
		return fail(400, { error: 'invalid' })
	}

	if (ticketDenied(caller, videoId)) {
		return fail(401, { error: 'unauthenticated' })
	}

	// Read through a bounded reader so a chunked body without content-length
	// cannot force the server to buffer an unbounded payload.
	let rawBody: Uint8Array

	try {
		rawBody = await readBounded(request, MAX_BODY_BYTES)
	} catch {
		return fail(400, { error: 'invalid' })
	}

	let body: unknown

	try {
		body = JSON.parse(new TextDecoder().decode(rawBody))
	} catch {
		// oxlint-disable-next-line anti-slop/no-known-value-widening
		body = null
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const context = (body as { reloadPlaybackContext?: unknown } | null)?.reloadPlaybackContext

	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	if (typeof context !== 'string' || context.length > MAX_BODY_BYTES || !BASE64.test(context)) {
		return fail(400, { error: 'invalid' })
	}

	const limited = playerLimited(caller)

	if (limited) {
		return limited
	}

	try {
		return Response.json(await reloadSabr(videoId, context), { headers: NO_STORE })
	} catch (error) {
		return errorResponse(videoId, error)
	}
}

/** `POST /player/<id>/license?drm=<drmParams>` with the raw Widevine challenge as the body. */
// oxlint-disable-next-line eslint/func-style
export const license: APIRoute = async ({ params, request, url, locals, clientAddress }) => {
	if (needsSignIn(locals.user)) {
		return fail(401, { error: 'unauthenticated' })
	}

	const caller = { request, user: locals.user, clientAddress }
	const videoId = params.id
	const drmParams = url.searchParams.get('drm')

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!isVideoId(videoId) || !drmParams) {
		return fail(400, { error: 'invalid' })
	}

	if (ticketDenied(caller, videoId)) {
		return fail(401, { error: 'unauthenticated' })
	}

	// Read through a bounded reader so a chunked body without content-length
	// cannot force the server to buffer an unbounded payload.
	let challenge: Uint8Array

	try {
		challenge = await readBounded(request, MAX_BODY_BYTES)
	} catch {
		return fail(400, { error: 'invalid' })
	}

	if (challenge.length === 0) {
		return fail(400, { error: 'invalid' })
	}

	const limited = playerLimited(caller)

	if (limited) {
		return limited
	}

	try {
		const bytes = await exchangeLicense(videoId, drmParams, challenge)

		return new Response(bytes, {
			headers: { ...NO_STORE, 'content-type': 'application/octet-stream' },
		})
	} catch (error) {
		return errorResponse(videoId, error)
	}
}

/** `GET /player/<id>/live/<itag>/<sq>`: one self-initializing IOS VP9 segment. */
export const liveVp9Segment: APIRoute = route.public(
	async ({ params, request, locals, clientAddress }) => {
		if (needsSignIn(locals.user)) {
			return fail(401, { error: 'unauthenticated' })
		}

		const videoId = params.id
		const itag = Number(params.itag)
		const sq = Number(params.sq)

		if (
			!isVideoId(videoId) ||
			!/^\d+$/u.test(params.itag ?? '') ||
			!/^\d+$/u.test(params.sq ?? '') ||
			!Number.isSafeInteger(itag) ||
			!Number.isSafeInteger(sq)
		) {
			return fail(400, { error: 'invalid' })
		}

		if (ticketDenied({ request, user: locals.user, clientAddress }, videoId)) {
			return fail(401, { error: 'unauthenticated' })
		}

		const subject = subjectKey(locals.user, request, clientAddress)
		const release = proxyStreamSlot(subject, true)

		if (release instanceof Response) {
			return release
		}

		try {
			const target = await segmentUrl(videoId, itag, sq)

			if (target === null) {
				release?.()

				return new Response(null, { status: 404, headers: NO_STORE })
			}

			const headers = new Headers()
			const range = request.headers.get('range')

			if (range !== null) {
				headers.set('range', range)
			}

			return await relay(request, target, headers, undefined, release, subject, {
				mediaOnly: true,
				contentType: 'video/webm',
				// oxlint-disable-next-line typescript/promise-function-async
				retryForbidden: (rejected) => segmentUrl(videoId, itag, sq, rejected),
			})
		} catch (error) {
			release?.()

			return errorResponse(videoId, error)
		}
	},
)

export { proxy } from './proxy'

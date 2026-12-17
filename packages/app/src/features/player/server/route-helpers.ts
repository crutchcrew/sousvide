import { invariant } from '@crutchcrew/invariant'
import type { PlaybackError } from '@sousvide/player/playback'

import { logLimit } from '#/server/limit-log'
import { subjectKey, tooManyRequests } from '#/server/limits'
import { YoutubeBlockedError } from '#/server/youtube'

import { UnplayableError } from './resolve'
import { playerRetryAfter, type Caller } from './ticket-gate'

export const NO_STORE = { 'cache-control': 'no-store' }

export function fail(
	status: number,
	body: PlaybackError,
	headers?: Record<string, string>,
): Response {
	return Response.json(body, { status, headers: { ...NO_STORE, ...headers } })
}

/** Seconds until the player bucket has room for this caller, null when under the limit. Logs a refusal. */
function playerRetryAfterLogged(caller: Caller): number | null {
	const retryAfter = playerRetryAfter(caller)

	if (retryAfter !== null) {
		logLimit('player', subjectKey(caller.user, caller.request, caller.clientAddress), retryAfter)
	}

	return retryAfter
}

/** A 429 for the player bucket shared by the PO-token-minting routes, or null when under the limit. */
export function playerLimited(caller: Caller): Response | null {
	const retryAfter = playerRetryAfterLogged(caller)

	return retryAfter === null
		? null
		: fail(429, { error: 'rate-limited' }, { 'retry-after': `${retryAfter}` })
}

/**
 * The same limit for the native transcript route, which shares the bucket: the native error
 * envelope with `Retry-After`, not the `/player/*` shape. The watch document spends the bucket in
 * its gate (`watchGate`).
 */
export function nativePlayerLimited(caller: Caller): Response | null {
	const retryAfter = playerRetryAfterLogged(caller)

	return retryAfter === null ? null : tooManyRequests(retryAfter)
}

export function errorResponse(videoId: string, cause: unknown): Response {
	if (cause instanceof YoutubeBlockedError) {
		return fail(503, { error: 'blocked' })
	}

	if (cause instanceof UnplayableError) {
		return fail(cause.status, { error: 'unplayable', reason: cause.reason })
	}

	invariant.error('[player]', videoId, cause)

	return fail(502, { error: 'upstream' })
}

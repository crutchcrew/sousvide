import { invariant } from '@crutchcrew/invariant'

import { logLimit } from '#/server/limit-log'
import { subjectKey, tooManyRequests } from '#/server/limits'
import { YoutubeBlockedError } from '#/server/youtube'

import type { PlaybackError } from '../api'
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
		: fail(429, { error: 'rate-limited' }, { 'retry-after': String(retryAfter) })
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

// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function errorResponse(videoId: string, error: unknown): Response {
	if (error instanceof YoutubeBlockedError) {
		return fail(503, { error: 'blocked' })
	}

	if (error instanceof UnplayableError) {
		return fail(error.status, { error: 'unplayable', reason: error.reason })
	}

	invariant.error('[player]', videoId, error)

	return fail(502, { error: 'upstream' })
}

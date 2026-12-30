import { TICKET_HEADER } from '#/lib/ticket'
import { tickets } from '#/server/auth/token-service'
import { logLimit } from '#/server/limit-log'
import {
	checkLimits,
	clientKey,
	LIMITS,
	subjectGroup,
	subjectKey,
	tooManyRequests,
} from '#/server/limits'
import { isPublicMode, needsSignIn } from '#/server/policy'
import type { User } from '#/server/user'

import { WATCH_PARTS, type WatchPart, type WatchPartError } from '../api'
import type { WatchGate } from './watch-document'

/** What the gate needs from a request. */
export interface Caller {
	request: Request
	user: User | null
	clientAddress: string
}

/** Seconds until the player bucket (shared by the PO-token routes and ticket minting) has a token, or null when under the limit. */
export function playerRetryAfter({ request, user, clientAddress }: Caller): number | null {
	return checkLimits([
		`${subjectKey(user, request, clientAddress)}:player`,
		LIMITS.player,
		subjectGroup(user, request, clientAddress),
	])
}

/**
 * Whether an anonymous request on a public instance lacks a valid ticket (for `videoId`, or any
 * video when null). Signed-in users and private mode (where `needsSignIn` already ran) are never
 * denied here.
 */
export function ticketDenied(caller: Caller, videoId: string | null): boolean {
	const { request, user, clientAddress } = caller

	if (user || !isPublicMode()) {
		return false
	}

	return !tickets.verifyTicket(
		request.headers.get(TICKET_HEADER),
		videoId,
		clientKey(request, clientAddress),
	)
}

/** Whether the proxy must refuse: private mode without a user, or public mode without a valid ticket. */
export function proxyDenied(caller: Caller): boolean {
	return needsSignIn(caller.user) || ticketDenied(caller, null)
}

/**
 * A ticket for an anonymous visitor on a public instance, or null for signed-in users, private
 * mode, and a visitor over the player limit (so a script can't farm tickets).
 */
export function mintTicket(caller: Caller, videoId: string): string | null {
	if (caller.user || !isPublicMode() || playerRetryAfter(caller) !== null) {
		return null
	}

	return tickets.signTicket(videoId, clientKey(caller.request, caller.clientAddress))
}

/** The 429 for a caller over the player-proxy bucket (media segments and storyboard sheets), or null when under the limit. */
export function proxyLimited(caller: Caller): Response | null {
	const subject = subjectKey(caller.user, caller.request, caller.clientAddress)
	const group = subjectGroup(caller.user, caller.request, caller.clientAddress)
	const retryAfter = checkLimits([`${subject}:proxy`, LIMITS.proxyRequests, group])

	if (retryAfter === null) {
		return null
	}

	logLimit('proxy-requests', subject, retryAfter)

	return tooManyRequests(retryAfter)
}

/** The 401 or 429 for a request the proxy refuses before looking at it, or null. */
export function proxyGate(caller: Caller): Response | null {
	return (
		proxyLimited(caller) ?? (proxyDenied(caller) ? new Response('sign in', { status: 401 }) : null)
	)
}

/** The parts of the watch document that cost a PO token, a third party or a second YouTube request. */
const GATED_PARTS = new Set<WatchPart>(['playback', 'ticket', 'segments', 'dearrow', 'counts'])

const RATE_LIMITED: WatchPartError = {
	code: 'RATE_LIMITED',
	message: 'Too many requests. Try again later',
}

const TICKET_REQUIRED: WatchPartError = {
	code: 'TICKET_REQUIRED',
	message: 'A valid playback ticket is required',
}

/**
 * The gate of one `GET /api/watch/<id>`: which parts this caller may not have, and the ticket to
 * hand out. `parts` is null for the whole document.
 *
 * - A request that names a gated part takes one token of the player bucket, however many it names
 *   and whoever calls. With the bucket empty every gated part is refused, and nothing is minted.
 * - A signed-in caller needs no ticket and gets none. (Private mode never lets an anonymous
 *   caller this far: the middleware answers 401.)
 * - An anonymous caller on a public instance who asks for the whole document gets a new ticket,
 *   and playback with it: that is the app's and the watch page's first load.
 * - Asking for parts mints nothing, or a script could farm tickets one cheap request at a time:
 *   `playback` needs the still-valid ticket in the header, and `ticket` renews that one, even
 *   expired, until 6 hours after it was first issued.
 */
export function watchGate(
	caller: Caller,
	videoId: string,
	parts: readonly WatchPart[] | null,
): WatchGate {
	const gated = (parts ?? WATCH_PARTS).filter((part) => GATED_PARTS.has(part))

	if (gated.length === 0) {
		return { ticket: null, refused: {} }
	}

	const { request, user, clientAddress } = caller
	const retryAfter = playerRetryAfter(caller)

	if (retryAfter !== null) {
		logLimit('player', subjectKey(user, request, clientAddress), retryAfter)

		return {
			ticket: null,
			refused: Object.fromEntries(gated.map((part) => [part, RATE_LIMITED])),
			retryAfter,
		}
	}

	if (user || !isPublicMode()) {
		return { ticket: null, refused: {} }
	}

	const client = clientKey(request, clientAddress)

	if (parts === null) {
		return { ticket: tickets.signTicket(videoId, client), refused: {} }
	}

	const held = request.headers.get(TICKET_HEADER)
	const renewed = gated.includes('ticket') ? tickets.renewTicket(held, videoId, client) : null
	const refused: WatchGate['refused'] = {}

	if (gated.includes('playback') && !tickets.verifyTicket(held, videoId, client)) {
		refused.playback = TICKET_REQUIRED
	}

	if (gated.includes('ticket') && renewed === null) {
		refused.ticket = TICKET_REQUIRED
	}

	return { ticket: renewed, refused }
}

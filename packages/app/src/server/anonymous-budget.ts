import { TICKET_HEADER } from '../lib/ticket'
import { tickets } from './auth/token-service'
import { checkLimits, clientKey, LIMITS, subjectGroup, tooManyRequests } from './limits'
import { isPublicMode } from './policy'
import type { User } from './user'

/** The watch document and its comments, chat and transcript: `/api/watch/<videoId>[/…]`. */
const WATCH_API = '/api/watch/'

/*
 * Routes that call YouTube on a cache miss: the pages, and the API reads behind the same screens,
 * which would otherwise be a way around the pages' budget.
 */
const UPSTREAM_PREFIXES = [
	'/shorts/',
	'/@',
	'/channel/',
	WATCH_API,
	'/api/channels/',
	'/api/playlists/',
	'/partials/playlist',
	'/partials/channel-search',
]

/** What an anonymous request draws on: the upstream budget, or the one of Astro's image endpoint, which re-encodes on every request. */
function anonymousBudget(pathname: string): 'pages' | 'images' | null {
	const exactPath = pathname.endsWith('/') && pathname !== '/' ? pathname.slice(0, -1) : pathname

	if (exactPath === '/_image') {
		return 'images'
	}

	if (
		exactPath === '/watch' ||
		exactPath === '/playlist' ||
		UPSTREAM_PREFIXES.some((prefix) => pathname.startsWith(prefix))
	) {
		return 'pages'
	}

	return null
}

/*
 * A watch-document request that carries a valid ticket for its video. The ticket was minted for a
 * request that was itself counted (the `/watch` page, or the whole document), so the player's
 * follow-up requests for parts of the document pay once, not again. It is the check the player
 * routes make (`ticketDenied`, features/player/server/ticket-gate.ts): same header, same client key.
 */
function holdsTicket(request: Request, pathname: string, client: string): boolean {
	if (!pathname.startsWith(WATCH_API)) {
		return false
	}

	const [videoId = ''] = pathname.slice(WATCH_API.length).split('/')

	return tickets.verifyTicket(request.headers.get(TICKET_HEADER), videoId, client)
}

/**
 * The 429 for a signed-out visitor who has used up the upstream budget on a public instance, or
 * null to let the request through. Each client has its own bucket, and one instance-wide bucket per
 * kind caps all anonymous clients together, so many addresses can't add up past it. Signed-in users
 * and private instances (which already turn anonymous visitors away) are never limited here.
 */
export function anonymousBudgetDenial({
	request,
	url,
	user,
	clientAddress,
	publicMode = isPublicMode(),
}: {
	request: Request
	url: URL
	user: User | null
	clientAddress: string
	publicMode?: boolean
}): Response | null {
	const kind = anonymousBudget(url.pathname)

	if (user !== null || !publicMode || kind === null) {
		return null
	}

	const client = clientKey(request, clientAddress)

	if (holdsTicket(request, url.pathname, client)) {
		return null
	}

	const group = subjectGroup(null, request, clientAddress)

	const retryAfter =
		kind === 'pages'
			? checkLimits(
					[`ip:${client}:pages`, LIMITS.anonymousPages, group],
					['anonymous:pages', LIMITS.anonymousPagesGlobal, 'anonymous'],
				)
			: checkLimits(
					[`ip:${client}:images`, LIMITS.anonymousImages, group],
					['anonymous:images', LIMITS.anonymousImagesGlobal, 'anonymous'],
				)

	return retryAfter === null ? null : tooManyRequests(retryAfter)
}

import * as v from 'valibot'

import { ticketHeaders } from '#/lib/playback-ticket'

import type { NativeComments } from '../shared/comments'

export type CommentSort = 'top' | 'new'

export type CommentsResult =
	| { kind: 'ok'; page: NativeComments }
	| { kind: 'busy'; retryAfter: number | null }
	| { kind: 'failed' }
	/* The caller cancelled the request; nothing went wrong and nothing is cached. */
	| { kind: 'aborted' }

export interface CommentsRequest {
	sort: CommentSort
	continuation?: string | null
	signal?: AbortSignal
}

type Fetcher = (
	input: string,
	init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<Response>

/** Both default to the real thing; specs pass their own. */
interface CommentsDependencies {
	fetcher?: Fetcher
	now?: () => number
}

/* WTUX-1: first pages are cached for 15 minutes, so switching sort back or navigating back is instant. */
const CACHE_MS = 15 * 60 * 1000

const CACHE_LIMIT = 20

/* The part of a page the state cannot work without; the contract vouches for each comment's fields. */
const commentRef = v.object({ id: v.string() })

const commentsPage = v.object({
	commentsDisabled: v.boolean(),
	commentCount: v.nullable(v.number()),
	comments: v.array(commentRef),
	nextCursor: v.nullable(v.string()),
})

const cache = new Map<string, { page: NativeComments; storedAt: number }>()

/** For specs: the cache is module-wide, so each one starts clean. */
export function clearCommentsCache(): void {
	cache.clear()
}

/**
 * `Retry-After` is whole seconds or an HTTP date. The wait is rounded up and never under a second,
 * so a countdown always has something to show; null when the header is missing or unreadable, and
 * the caller then lets the user retry at once.
 */
function parseRetryAfter(header: string | null, now: number): number | null {
	if (header === null) {
		return null
	}

	const value = header.trim()
	const seconds = /^\d+$/u.test(value) ? Number(value) : (Date.parse(value) - now) / 1000

	return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : null
}

function cachedPage(key: string, now: number): NativeComments | null {
	const entry = cache.get(key)

	if (!entry) {
		return null
	}

	if (now - entry.storedAt >= CACHE_MS) {
		cache.delete(key)

		return null
	}

	return entry.page
}

function storePage(key: string, page: NativeComments, now: number): void {
	// Re-inserting moves the key to the end, so the map's first key is always the oldest.
	cache.delete(key)
	cache.set(key, { page, storedAt: now })

	for (const oldest of cache.keys()) {
		if (cache.size <= CACHE_LIMIT) {
			break
		}

		cache.delete(oldest)
	}
}

/**
 * One page of a video's comments, or of a thread's replies when `continuation` is that comment's
 * `repliesCursor`; it is sent as `cursor`. Never throws: 429 and 503 (the route's `RATE_LIMITED`) are `busy`,
 * a cancelled request is `aborted`, everything else that goes wrong is `failed`.
 */
export async function fetchComments(
	videoId: string,
	{ sort, continuation = null, signal }: CommentsRequest,
	{ fetcher = fetch, now = Date.now }: CommentsDependencies = {},
): Promise<CommentsResult> {
	const key = `${videoId}:${sort}`

	if (continuation === null) {
		const hit = cachedPage(key, now())

		if (hit) {
			return { kind: 'ok', page: hit }
		}
	}

	const query = new URLSearchParams({ sort })

	if (continuation !== null) {
		query.set('cursor', continuation)
	}

	try {
		/* With the page's playback ticket, so a visitor reading comments does not spend the page budget again. */
		const response = await fetcher(`/api/watch/${encodeURIComponent(videoId)}/comments?${query}`, {
			signal,
			headers: ticketHeaders(),
		})

		if (response.status === 429 || response.status === 503) {
			return {
				kind: 'busy',
				retryAfter: parseRetryAfter(response.headers.get('Retry-After'), now()),
			}
		}

		if (!response.ok) {
			return { kind: 'failed' }
		}

		const body: unknown = await response.json()

		if (!v.is(commentsPage, body)) {
			return { kind: 'failed' }
		}

		// SAFETY: the route's contract gives every comment its fields; `commentsPage` checked the list itself.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
		const page = body as NativeComments

		if (continuation === null) {
			storePage(key, page, now())
		}

		return { kind: 'ok', page }
	} catch {
		return signal?.aborted === true ? { kind: 'aborted' } : { kind: 'failed' }
	}
}

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { nativeCommentFactory, nativeCommentsFactory } from '#tests/factories/native-comment'

import { clearCommentsCache, fetchComments } from './comments-api'

const aliceComment = nativeCommentFactory.build({ id: 'UgxAlice' })

const page = nativeCommentsFactory.build({
	commentCount: 1,
	comments: [aliceComment],
	nextCursor: 'next',
})

/** A fetcher that answers each call in turn and records the URLs it was asked for. */
function fakeFetcher(...responses: (Response | Error)[]) {
	const urls: string[] = []
	const queue = [...responses]

	return {
		urls,
		fetcher: async (input: string) => {
			urls.push(input)

			// Settle on a later microtask, as a real fetch does.
			await Promise.resolve()

			const next = queue.shift() ?? new Response('{}', { status: 500 })

			if (next instanceof Error) {
				throw next
			}

			return next
		},
	}
}

function okResponse() {
	return Response.json(page)
}

/** A fetcher that settles on a later microtask and rejects once its signal is aborted. */
function abortableFetcher(onSignal: (signal: AbortSignal | undefined) => void) {
	return async (_input: string, init?: { signal?: AbortSignal }) => {
		onSignal(init?.signal)
		await Promise.resolve()
		init?.signal?.throwIfAborted()

		return okResponse()
	}
}

describe('fetchComments', () => {
	beforeEach(() => {
		clearCommentsCache()
	})

	afterEach(() => {
		clearCommentsCache()
	})

	describe('on success', () => {
		it('returns the page and asks for the sort', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse())

			const result = await fetchComments('dQw4w9WgXcQ', { sort: 'new' }, { fetcher })

			expect(result).toEqual({ kind: 'ok', page })
			expect(urls).toEqual(['/api/watch/dQw4w9WgXcQ/comments?sort=new'])
		})

		it('encodes the continuation and the video id', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse())

			await fetchComments('a/b', { sort: 'top', continuation: 'x&y=z+1 2' }, { fetcher })

			expect(urls).toEqual(['/api/watch/a%2Fb/comments?sort=top&cursor=x%26y%3Dz%2B1+2'])
		})
	})

	describe('when the server is busy', () => {
		it('reads Retry-After seconds from a 429', async () => {
			const { fetcher } = fakeFetcher(
				new Response('', { status: 429, headers: { 'Retry-After': '30' } }),
			)

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({
				kind: 'busy',
				retryAfter: 30,
			})
		})

		it('rounds an HTTP date from a 503 up to whole seconds from now', async () => {
			const now = Date.parse('2026-11-09T12:00:00.500Z')

			const { fetcher } = fakeFetcher(
				new Response('', {
					status: 503,
					headers: { 'Retry-After': new Date(now + 4500).toUTCString() },
				}),
			)

			expect(await fetchComments('v', { sort: 'top' }, { fetcher, now: () => now })).toEqual({
				kind: 'busy',
				retryAfter: 5,
			})
		})

		it('waits at least a second', async () => {
			const { fetcher } = fakeFetcher(
				new Response('', { status: 429, headers: { 'Retry-After': '0' } }),
			)

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({
				kind: 'busy',
				retryAfter: 1,
			})
		})

		it.each([null, 'soon'])('has no wait for Retry-After %p', async (header) => {
			const headers = header === null ? undefined : { 'Retry-After': header }
			const { fetcher } = fakeFetcher(new Response('', { status: 429, headers }))

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({
				kind: 'busy',
				retryAfter: null,
			})
		})
	})

	describe('when something else goes wrong', () => {
		it('fails on a 500', async () => {
			const { fetcher } = fakeFetcher(new Response('', { status: 500 }))

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({ kind: 'failed' })
		})

		it('fails on a network error', async () => {
			const { fetcher } = fakeFetcher(new TypeError('offline'))

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({ kind: 'failed' })
		})

		it('fails on JSON that is not a comments page', async () => {
			const { fetcher } = fakeFetcher(Response.json({ error: 'nope' }))

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({ kind: 'failed' })
		})

		it('fails on invalid JSON', async () => {
			const { fetcher } = fakeFetcher(new Response('<html>'))

			expect(await fetchComments('v', { sort: 'top' }, { fetcher })).toEqual({ kind: 'failed' })
		})
	})

	describe('cancelling', () => {
		it('hands the signal to the fetcher', async () => {
			const controller = new AbortController()
			const signals: (AbortSignal | undefined)[] = []

			const fetcher = abortableFetcher((signal) => {
				signals.push(signal)
			})

			await fetchComments('v', { sort: 'top', signal: controller.signal }, { fetcher })

			expect(signals).toEqual([controller.signal])
		})

		it('is aborted, not failed, when the request is cancelled', async () => {
			const controller = new AbortController()

			const fetcher = abortableFetcher(() => {
				controller.abort()
			})

			expect(
				await fetchComments('v', { sort: 'top', signal: controller.signal }, { fetcher }),
			).toEqual({ kind: 'aborted' })
		})

		it('does not cache a cancelled first page', async () => {
			const controller = new AbortController()

			const aborting = abortableFetcher(() => {
				controller.abort()
			})

			await fetchComments('v', { sort: 'top', signal: controller.signal }, { fetcher: aborting })

			const { fetcher, urls } = fakeFetcher(okResponse())
			await fetchComments('v', { sort: 'top' }, { fetcher })

			expect(urls).toHaveLength(1)
		})
	})

	describe('caching', () => {
		const start = Date.parse('2026-11-09T12:00:00Z')

		it('serves a first page again within 15 minutes', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse())

			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })

			const again = await fetchComments(
				'v',
				{ sort: 'top' },
				{ fetcher, now: () => start + 14 * 60_000 },
			)

			expect(again).toEqual({ kind: 'ok', page })
			expect(urls).toHaveLength(1)
		})

		it('fetches again after 15 minutes', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse(), okResponse())

			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start + 15 * 60_000 })

			expect(urls).toHaveLength(2)
		})

		it('keeps each sort and video apart', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse(), okResponse(), okResponse())

			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'new' }, { fetcher, now: () => start })
			await fetchComments('w', { sort: 'top' }, { fetcher, now: () => start })

			expect(urls).toHaveLength(3)
		})

		it('never caches a continuation page', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse(), okResponse())

			await fetchComments('v', { sort: 'top', continuation: 'c' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'top', continuation: 'c' }, { fetcher, now: () => start })

			expect(urls).toHaveLength(2)
		})

		it('does not let a continuation page answer a first-page request', async () => {
			const { fetcher, urls } = fakeFetcher(okResponse(), okResponse())

			await fetchComments('v', { sort: 'top', continuation: 'c' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })

			expect(urls).toHaveLength(2)
		})

		it('never caches a failure or a busy answer', async () => {
			const { fetcher, urls } = fakeFetcher(
				new Response('', { status: 500 }),
				new Response('', { status: 429 }),
				okResponse(),
			)

			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })
			await fetchComments('v', { sort: 'top' }, { fetcher, now: () => start })

			expect(urls).toHaveLength(3)
		})

		it('drops the oldest entry once 20 are stored', async () => {
			const { fetcher, urls } = fakeFetcher(...Array.from({ length: 22 }, () => okResponse()))

			await Promise.all(
				Array.from({ length: 21 }, async (_, index) => {
					await fetchComments(`video${index}`, { sort: 'top' }, { fetcher, now: () => start })
				}),
			)

			await fetchComments('video20', { sort: 'top' }, { fetcher, now: () => start })
			await fetchComments('video0', { sort: 'top' }, { fetcher, now: () => start })

			expect(urls).toHaveLength(22)
			expect(urls.at(-1)).toBe('/api/watch/video0/comments?sort=top')
		})
	})
})

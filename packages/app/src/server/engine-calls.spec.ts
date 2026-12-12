import { describe, expect, it } from 'bun:test'

import { cached } from './cache'
import { engineTrust } from './engine'
import { engineInvalidate, engineLimits, type FeedPools } from './engine-calls'
import { HttpError } from './http-error'

const SECRET = 'e'.repeat(64)

const behind = engineTrust(SECRET)

/** The headers the engine's own calls carry; a test leaves some out. */
type EngineHeaders = Partial<Record<'x-sousvide-engine' | 'x-sousvide-probe', string>>

/** A body the engine might post: invalidation events, or limit checks (malformed ones too). */
interface CallBody {
	events?: { kind: string; key?: string; userId?: string }[]
	checks?: string[][] | string
}

const fromEngine: EngineHeaders = { 'x-sousvide-engine': SECRET, 'x-sousvide-probe': '1' }

const owned = { trust: behind, owned: true }

interface Recorded extends FeedPools {
	forgotten: string[]
}

function pools(): Recorded {
	const forgotten: string[] = []

	return {
		forgotten,
		forgetRecommendationPool(userId) {
			forgotten.push(`recommendation:${userId}`)
		},
		forgetSubscriptionPool(userId) {
			forgotten.push(`subscription:${userId}`)
		},
	}
}

function post(path: string, body: string, headers: EngineHeaders = fromEngine): Request {
	return new Request(`http://localhost/api/engine/${path}`, { method: 'POST', body, headers })
}

/** The status, whether the handler answered or threw the route's `HttpError`. */
async function status(answer: Promise<Response>): Promise<number> {
	try {
		const response = await answer

		return response.status
	} catch (error) {
		if (error instanceof HttpError) {
			return error.status
		}

		throw error
	}
}

/** What `engineLimits` answers to one check of `key` in the `progress` bucket, as text. */
async function retryAfter(key: string): Promise<string> {
	const body = JSON.stringify({ checks: [[key, 'progress', 'user:engine-calls-spec']] })
	const response = await engineLimits(post('limits', body), owned)

	return response.text()
}

/** The status of an invalidation with `body`. */
async function invalidate(
	body: CallBody,
	{ headers = fromEngine, options = owned, recorded = pools() } = {},
): Promise<number> {
	const request = post('invalidate', JSON.stringify(body), headers)

	return status(engineInvalidate(request, recorded, options))
}

/** The status of a limit check with `body`. */
async function limits(body: CallBody, headers = fromEngine): Promise<number> {
	const request = post('limits', JSON.stringify(body), headers)

	return status(engineLimits(request, owned))
}

describe('the engine’s calls', () => {
	describe('engineInvalidate', () => {
		it('answers 404 to anyone but the engine, and when no API area is the engine’s', async () => {
			const body = { events: [] }

			const statuses = await Promise.all([
				invalidate(body, { headers: {} }),
				invalidate(body, { headers: { 'x-sousvide-engine': SECRET } }),
				invalidate(body, { options: { trust: behind, owned: false } }),
			])

			expect(statuses).toEqual([404, 404, 404])
		})

		it('drops a cached entry and the pools the engine names', async () => {
			const key = `engine-calls-spec:${crypto.randomUUID()}`
			const recorded = pools()
			let loads = 0

			async function load(): Promise<number> {
				const value = await cached(key, 60_000, async () => {
					loads += 1

					return loads
				})

				return value
			}

			const before = [await load(), await load()]

			const events = [
				{ kind: 'cached', key },
				{ kind: 'recommendation-pool', userId: 'u1' },
				{ kind: 'subscription-pool', userId: 'u1' },
			]

			const answered = await invalidate({ events }, { recorded })

			expect({ before, answered, after: await load(), forgotten: recorded.forgotten }).toEqual({
				before: [1, 1],
				answered: 204,
				after: 2,
				forgotten: ['recommendation:u1', 'subscription:u1'],
			})
		})

		it('refuses an event it doesn’t know, and applies none of the batch', async () => {
			const key = `engine-calls-spec:${crypto.randomUUID()}`

			async function value(fallback: string): Promise<string> {
				const found = await cached(key, 60_000, async () => {
					await Promise.resolve()

					return fallback
				})

				return found
			}

			await value('kept')

			const answered = await invalidate({
				events: [{ kind: 'cached', key }, { kind: 'everything' }],
			})

			expect({ answered, value: await value('reloaded') }).toEqual({
				answered: 400,
				value: 'kept',
			})
		})
	})

	describe('engineLimits', () => {
		it('spends the named bucket as the route would, and answers the Retry-After once it is empty', async () => {
			const key = `user:${crypto.randomUUID()}:progress`
			const answers: string[] = []

			// `progress` holds 60 tokens
			for (let spent = 0; spent < 61; spent += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each check spends the bucket the next one reads.
				answers.push(await retryAfter(key))
			}

			expect({ first: answers[0], last: answers[60] }).toEqual({
				first: '{"retryAfter":null}',
				last: '{"retryAfter":1}',
			})
		})

		it('refuses an unknown limit name, a malformed body, and anyone but the engine', async () => {
			const statuses = await Promise.all([
				limits({ checks: [['k', 'nope', 'g']] }),
				limits({ checks: 'k' }),
				limits({ checks: [] }, {}),
			])

			expect(statuses).toEqual([400, 400, 404])
		})
	})
})

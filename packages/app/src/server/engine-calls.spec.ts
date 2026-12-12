import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'

import { tokenService } from './auth/token-service'
import { cached } from './cache'
import { db } from './db'
import { engineTrust } from './engine'
import { engineInvalidate, type FeedPools } from './engine-calls'
import { HttpError } from './http-error'
import { trackWarming, warmingProgress } from './import-warming'

const SECRET = 'e'.repeat(64)

const behind = engineTrust(SECRET)

/** The headers the engine's own calls carry; a test leaves some out. */
type EngineHeaders = Partial<Record<'x-sousvide-engine' | 'x-sousvide-probe', string>>

/** A body the engine might post: invalidation events (malformed ones too). */
interface CallBody {
	events?: { kind: string; key?: string; userId?: string; since?: number }[]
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

/** The status of an invalidation with `body`. */
async function invalidate(
	body: CallBody,
	{ headers = fromEngine, options = owned, recorded = pools() } = {},
): Promise<number> {
	const request = post('invalidate', JSON.stringify(body), headers)

	return status(engineInvalidate(request, recorded, options))
}

/** The answer to the engine's invalidation of `events`. */
async function reply(events: CallBody['events'], recorded: FeedPools): Promise<Response> {
	return engineInvalidate(post('invalidate', JSON.stringify({ events })), recorded, owned)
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

		it('answers a warm-feeds event with the warm-up’s progress, then ready', async () => {
			const recorded = pools()
			const warmed: string[] = []

			recorded.warmAfterImport = async (userId, onProgress) => {
				warmed.push(userId)
				onProgress({ phase: 'channels', done: 1, total: 2 })
				await Promise.resolve()
				onProgress({ phase: 'feed' })
			}

			const events = [
				{ kind: 'subscription-pool', userId: 'u1' },
				{ kind: 'warm-feeds', userId: 'u1', since: Date.now() },
			]

			const response = await reply(events, recorded)
			const text = await response.text()

			expect({
				status: response.status,
				type: response.headers.get('content-type'),
				lines: text
					.trim()
					.split('\n')
					.map((line) => JSON.parse(line)),
				warmed,
				forgotten: recorded.forgotten,
			}).toEqual({
				status: 200,
				type: 'application/x-ndjson',
				lines: [
					// Sent as the warm-up reports it, before its first await
					{ type: 'progress', progress: { phase: 'channels', done: 1, total: 2 } },
					{ type: 'started' },
					{ type: 'progress', progress: { phase: 'feed' } },
					{ type: 'ready' },
				],
				warmed: ['u1'],
				forgotten: ['subscription:u1'],
			})
		})

		it('ends a warm-up that fails or has no warm function with ready', async () => {
			const failing = pools()

			failing.warmAfterImport = async () => {
				await Promise.resolve()
				throw new Error('YouTube is down')
			}

			const events = [{ kind: 'warm-feeds', userId: 'u1', since: 0 }]

			const texts = await Promise.all(
				[failing, pools()].map(async (recorded) => {
					const response = await reply(events, recorded)

					return response.text()
				}),
			)

			const lines = '{"type":"started"}\n{"type":"ready"}\n'

			expect(texts).toEqual([lines, lines])
		})

		it('cancels a warm-up, and keeps a cancel sent during the import for its warm-up only', async () => {
			const user = await userRowFactory
				.transient({ db })
				.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

			const recorded = pools()
			const signals: boolean[] = []

			recorded.warmAfterImport = async (userId) => {
				await trackWarming(userId, async (_, signal) => {
					await Promise.resolve()
					signals.push(signal.aborted)
				})
			}

			async function warm(since: number): Promise<void> {
				const response = await reply([{ kind: 'warm-feeds', userId: user.id, since }], recorded)

				await response.text()
			}

			const started = Date.now()
			const cancelled = await invalidate({ events: [{ kind: 'cancel-warming', userId: user.id }] })

			// Sent while the import was saving: its warm-up starts cancelled.
			await warm(started)
			// Held from before the next import: dropped.
			await invalidate({ events: [{ kind: 'cancel-warming', userId: user.id }] })
			await warm(Date.now() + 1)

			expect({ cancelled, signals, progress: warmingProgress(user.id) }).toEqual({
				cancelled: 204,
				signals: [true, false],
				progress: null,
			})
		})

		it('applies a batch the engine resends as it applied it once', async () => {
			const sid = `engine-calls-spec-${crypto.randomUUID()}`
			const key = `engine-calls-spec:${crypto.randomUUID()}`
			const jwt = await tokenService.signAccess({ sub: 'u-resent', sid })
			const recorded = pools()

			const events = [
				{ kind: 'session-revoked', sessionId: sid, revokedAt: Date.now() },
				...['user', 'api-tokens-of-user', 'basic-auth-of-user'].map((kind) => ({
					kind,
					userId: 'u-resent',
				})),
				{ kind: 'pairings-of-user', userId: 'u-resent', revokedAt: Date.now() },
				{ kind: 'api-token', hash: 'ab'.repeat(32) },
				{ kind: 'recommendation-pool', userId: 'u-resent' },
				{ kind: 'cached', key },
			]

			const answers = [
				await invalidate({ events }, { recorded }),
				await invalidate({ events }, { recorded }),
			]

			expect({
				answers,
				verified: await tokenService.verifyAccess(jwt),
				forgotten: recorded.forgotten,
			}).toEqual({
				answers: [204, 204],
				verified: null,
				forgotten: ['recommendation:u-resent', 'recommendation:u-resent'],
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
})

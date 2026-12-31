import { afterEach, describe, expect, it, vi } from 'bun:test'

// Re-import the module under test fresh for each test suite to avoid cross-test state pollution.
// Bun re-evaluates the module each time because of the dynamic import below.

describe('cached', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	describe('cached() – LRU behaviour', () => {
		it('caps at LRU_MAX and evicts the least-recently used entry', async () => {
			const { cached, cacheSize } = await import('./cache')

			// Warm the cache with LRU_MAX distinct keys.
			const LRU_MAX = 20_000
			const ttl = 60_000

			for (let i = 0; i < LRU_MAX; i += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await cached(`lru-key-${i}`, ttl, async () => i)
			}

			expect(cacheSize()).toBe(LRU_MAX)

			// Promote key 0 to front (most-recently used) so key 1 is now the LRU.
			await cached('lru-key-0', ttl, async () => 0)

			// Inserting one more entry must evict exactly one — the LRU.
			await cached('lru-key-new', ttl, async () => 999)
			expect(cacheSize()).toBe(LRU_MAX)
		})

		it('does not count expired entries against the LRU cap', async () => {
			vi.useFakeTimers()
			const { cached, cacheSize } = await import('./cache')

			// Insert LRU_MAX keys with a 1 ms TTL.
			const LRU_MAX = 20_000

			for (let i = 0; i < LRU_MAX; i += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await cached(`exp-key-${i}`, 1, async () => i)
			}

			expect(cacheSize()).toBe(LRU_MAX)

			// Wait for all entries to expire and the next sweep to be due.
			vi.advanceTimersByTime(60_000)

			// A fresh insert should sweep expired entries first; cache should stay within cap.
			await cached('exp-key-fresh', 60_000, async () => 1)
			// After the sweep and the one fresh insert the size should be 1.
			expect(cacheSize()).toBe(1)
		})
	})

	describe('cached() – TTL / eviction', () => {
		it('returns cached value while TTL is live', async () => {
			const { cached } = await import('./cache')
			let calls = 0

			// oxlint-disable-next-line eslint/func-style
			const fn = async () => {
				calls += 1

				return 'value'
			}

			await cached('ttl-key-1', 1000, fn)
			await cached('ttl-key-1', 1000, fn)
			expect(calls).toBe(1)
		})

		it('re-fetches after TTL expires', async () => {
			vi.useFakeTimers()
			const { cached } = await import('./cache')
			let calls = 0

			// oxlint-disable-next-line eslint/func-style
			const fn = async () => {
				calls += 1

				return 'value'
			}

			await cached('ttl-key-2', 5, fn)
			vi.advanceTimersByTime(20)
			await cached('ttl-key-2', 5, fn)
			expect(calls).toBe(2)
		})

		it('evicts a rejected promise so the next caller retries', async () => {
			const { cached } = await import('./cache')
			let calls = 0

			// oxlint-disable-next-line eslint/func-style
			const failing = async () => {
				calls += 1
				throw new Error('boom')
			}

			// oxlint-disable-next-line eslint/no-empty-function
			await cached('reject-key', 1000, failing).catch(() => {})
			// oxlint-disable-next-line eslint/no-empty-function
			await cached('reject-key', 1000, failing).catch(() => {})
			expect(calls).toBe(2)
		})

		describe('evictCached()', () => {
			it('drops the entries under a prefix and no others', async () => {
				const { cached, evictCached } = await import('./cache')
				let loads = 0

				async function load(): Promise<number> {
					loads += 1

					return loads
				}

				expect(await cached('evict:a', 60_000, load)).toBe(1)
				expect(await cached('evict:b', 60_000, load)).toBe(2)
				expect(await cached('evicted-not:a', 60_000, load)).toBe(3)

				evictCached('evict:')

				expect(await cached('evict:a', 60_000, load)).toBe(4)
				expect(await cached('evict:b', 60_000, load)).toBe(5)
				expect(await cached('evicted-not:a', 60_000, load)).toBe(3)
			})

			it('does not keep what a load in flight returns', async () => {
				const { cached, evictCached } = await import('./cache')
				const { promise, resolve } = Promise.withResolvers<string>()

				const early = cached('evict-flight:a', 60_000, async () => promise)

				evictCached('evict-flight:')
				resolve('asked before')

				expect(await early).toBe('asked before')
				expect(await cached('evict-flight:a', 60_000, async () => 'asked after')).toBe(
					'asked after',
				)
			})
		})

		describe('primeCached()', () => {
			it('serves a primed value to a later cached() call without running the loader', async () => {
				const { cached, primeCached } = await import('./cache')
				const loader = vi.fn<() => Promise<string>>().mockResolvedValue('loaded')

				primeCached('prime-key-1', 1000, 'primed')

				expect(await cached('prime-key-1', 1000, loader)).toBe('primed')
				expect(loader).not.toHaveBeenCalled()
			})

			it('replaces a settled entry', async () => {
				const { cached, primeCached } = await import('./cache')
				const loader = vi.fn<() => Promise<string>>().mockResolvedValue('loaded')

				await cached('prime-key-2', 1000, vi.fn<() => Promise<string>>().mockResolvedValue('old'))
				primeCached('prime-key-2', 1000, 'new')

				expect(await cached('prime-key-2', 1000, loader)).toBe('new')
			})

			it('is not overwritten by an initial load that resolves after priming', async () => {
				const { cached, primeCached } = await import('./cache')
				const loader = vi.fn<() => Promise<string>>().mockResolvedValue('loaded')
				const slow = Promise.withResolvers<string>()
				const slowLoader = vi.fn<() => Promise<string>>().mockReturnValue(slow.promise)
				const inFlight = cached('prime-key-3', 1000, slowLoader)

				primeCached('prime-key-3', 1000, 'primed')
				slow.resolve('late')
				await inFlight

				expect(await cached('prime-key-3', 1000, loader)).toBe('primed')
			})

			it('is not overwritten by a stale-while-refresh load that resolves after priming', async () => {
				vi.useFakeTimers()
				const { cached, primeCached } = await import('./cache')
				const loader = vi.fn<() => Promise<string>>().mockResolvedValue('loaded')
				const slow = Promise.withResolvers<string>()
				const slowLoader = vi.fn<() => Promise<string>>().mockReturnValue(slow.promise)

				await cached('prime-key-4', 100, vi.fn<() => Promise<string>>().mockResolvedValue('old'))
				vi.advanceTimersByTime(150)
				// Stale: answers at once and starts a background refresh that stays pending.
				expect(await cached('prime-key-4', 100, slowLoader)).toBe('old')

				primeCached('prime-key-4', 100, 'primed')
				slow.resolve('late')
				await slow.promise
				await Promise.resolve()

				expect(await cached('prime-key-4', 100, loader)).toBe('primed')
			})
		})
	})

	describe('mapLimitSettled', () => {
		it('keeps each outcome at its item index, failures included', async () => {
			const { mapLimitSettled } = await import('./cache')

			const results = await mapLimitSettled([1, 2, 3], 2, async (n) => {
				if (n === 2) {
					throw new Error('lookup failed')
				}

				return n * 10
			})

			expect(results).toEqual([
				{ status: 'fulfilled', value: 10 },
				{ status: 'rejected', reason: new Error('lookup failed') },
				{ status: 'fulfilled', value: 30 },
			])
		})
	})

	describe('mapLimit', () => {
		it('drops failed items and keeps the successes in order', async () => {
			const { mapLimit } = await import('./cache')

			const results = await mapLimit([1, 2, 3], 2, async (n) => {
				if (n === 2) {
					throw new Error('lookup failed')
				}

				return n * 10
			})

			expect(results).toEqual([10, 30])
		})
	})
})

import { invariant } from '@crutchcrew/invariant'

import {
	evictLru,
	LRU_MAX,
	pending,
	pushFront,
	remove,
	store,
	sweepExpired,
	type Entry,
	type Node,
} from './cache-lru'
import { counter } from './metrics'

const requests = counter('cache_requests_total', 'Cache lookups by result')

for (const result of ['hit', 'stale', 'miss']) {
	requests.inc(0, { result })
}

/**
 * In-memory TTL LRU cache (max 20 000 entries). Concurrent callers for the same
 * key share one in-flight promise, and rejected promises are evicted so the next
 * call retries. Resolved values are served stale for one additional TTL while a
 * single background refresh runs. Null results expire within five minutes and
 * are never served stale. Hard-expired entries are swept on insertion at most once a minute.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
	return cachedFor(key, () => ttlMs, fn)
}

/**
 * Like `cached`, but the TTL is chosen from the loaded value, for results that should live shorter or
 * longer than the usual (an empty answer is worth re-asking sooner than a full one).
 */
// oxlint-disable-next-line eslint/max-statements, typescript/promise-function-async
export function cachedFor<T>(
	key: string,
	ttlFor: (value: T) => number,
	fn: () => Promise<T>,
): Promise<T> {
	const now = Date.now()
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const existing = store.get(key) as Node<T> | undefined

	if (!existing && pending.has(key)) {
		requests.inc(1, { result: 'hit' })

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		return pending.get(key) as Promise<T>
	}

	if (existing && (!existing.entry.settled || existing.entry.hardExpiresAt > now)) {
		requests.inc(1, {
			result: existing.entry.settled && existing.entry.expiresAt <= now ? 'stale' : 'hit',
		})
		// Promote to front (most-recently used).
		remove(existing)
		pushFront(existing)

		if (existing.entry.settled && existing.entry.expiresAt <= now && !existing.entry.refresh) {
			const { entry } = existing
			const refresh = loadEntry(key, ttlFor, fn)
			entry.refresh = refresh.value
			refresh.value.then(
				() => {
					if (store.get(key) === existing && existing.entry === entry) {
						existing.entry = refresh
					}
				},
				() => {
					delete entry.refresh

					if (store.get(key) === existing && entry.hardExpiresAt <= Date.now()) {
						remove(existing)
						store.delete(key)
					}
				},
			)
		}

		return existing.entry.value
	}

	// A refresh that outlives the stale window must finish before another fetch starts.
	if (existing?.entry.refresh) {
		requests.inc(1, { result: 'hit' })

		return existing.entry.refresh
	}

	if (existing) {
		remove(existing)
		store.delete(key)
	}

	requests.inc(1, { result: 'miss' })

	if (import.meta.env.DEV) {
		invariant.debug(`[cache] miss ${key}`)
	}

	// Periodically sweep expired entries so they do not keep counting toward the cap.
	sweepExpired(now)

	const entry = loadEntry(key, ttlFor, fn)
	const { value } = entry

	if (store.size >= LRU_MAX) {
		evictLru()
	}

	const node: Node<T> = { key, entry, prev: null, next: null }
	store.set(key, node)
	pushFront(node)

	value.catch(() => {
		// oxlint-disable-next-line eslint/no-shadow, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const node = store.get(key) as Node<T> | undefined

		if (node?.entry.value === value) {
			remove(node)
			store.delete(key)
		}
	})

	return value
}

/**
 * Stores a value computed elsewhere as a settled entry, as if `cached` had just loaded it, so a
 * caller that already holds a fresh answer spares the next `cached` call a second computation. It
 * replaces any entry for the key; a load or refresh still in flight when this runs can no longer
 * overwrite the primed value. Returns `value`, so a caller can hand on what it stored.
 */
export function primeCached<T>(key: string, ttlMs: number, value: T): T {
	const now = Date.now()
	const existing = store.get(key)

	if (existing) {
		remove(existing)
		store.delete(key)
	}

	// A caller arriving during the in-flight load would otherwise be handed that older result.
	pending.delete(key)
	sweepExpired(now)

	if (store.size >= LRU_MAX) {
		evictLru()
	}

	const ttl = value === null ? Math.min(ttlMs, 5 * 60_000) : ttlMs

	const node: Node<unknown> = {
		key,
		entry: {
			value: Promise.resolve(value),
			expiresAt: now + ttl,
			hardExpiresAt: now + (value === null ? ttl : 2 * ttl),
			settled: true,
		},
		prev: null,
		next: null,
	}

	store.set(key, node)
	pushFront(node)

	return value
}

/**
 * Drops every entry whose key starts with `prefix`, with the loads and refreshes in flight for
 * them: what those return was asked for before the reason to drop it. For values that stop being
 * true all at once, such as stream URLs when the server's address changes.
 */
export function evictCached(prefix: string): void {
	for (const [key, node] of store) {
		if (key.startsWith(prefix)) {
			remove(node)
			store.delete(key)
		}
	}

	for (const key of pending.keys()) {
		if (key.startsWith(prefix)) {
			pending.delete(key)
		}
	}
}

function loadEntry<T>(key: string, ttlFor: (value: T) => number, fn: () => Promise<T>): Entry<T> {
	const entry: Entry<T> = {
		value: Promise.resolve().then(fn),
		expiresAt: Infinity,
		hardExpiresAt: Infinity,
		settled: false,
	}

	entry.value = entry.value.then((value) => {
		const base = ttlFor(value)
		const ttl = value === null ? Math.min(base, 5 * 60_000) : base
		const now = Date.now()
		entry.expiresAt = now + ttl
		entry.hardExpiresAt = now + (value === null ? ttl : 2 * ttl)
		entry.settled = true

		return value
	})
	pending.set(key, entry.value)

	// oxlint-disable-next-line eslint/func-style
	const clear = () => {
		if (pending.get(key) === entry.value) {
			pending.delete(key)
		}
	}

	entry.value.then(clear, clear)

	return entry
}

/** Test-only: number of entries currently held by `cached()`. */
export function cacheSize(): number {
	return store.size
}

// ---------------------------------------------------------------------------
// YouTube request counter
// ---------------------------------------------------------------------------

/**
 * Counts real requests to YouTube (RSS + youtubei.js), so a caller can measure a delta around a
 * unit of work (for example, one page render) and log "N YouTube requests" — the number that
 * should be 0 once every channel it touches is warm in the DB.
 */
let youtubeRequestCount = 0

export function recordYoutubeRequest(n = 1): void {
	youtubeRequestCount += n
}

export function getYoutubeRequestCount(): number {
	return youtubeRequestCount
}

/**
 * Maps items with at most `limit` concurrent calls and returns each item's outcome at its own
 * index, so a caller can tell a lookup that failed from one that found nothing. Failed items are
 * logged.
 */
export async function mapLimitSettled<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
	const results = Array.from<PromiseSettledResult<R>>({ length: items.length })
	let next = 0

	async function worker() {
		while (next < items.length) {
			// oxlint-disable-next-line eslint/no-plusplus
			const index = next++

			try {
				// oxlint-disable-next-line eslint/no-await-in-loop
				results[index] = { status: 'fulfilled', value: await fn(items[index]) }
			} catch (error) {
				invariant.warn('[mapLimit] item failed:', items[index], error)
				results[index] = { status: 'rejected', reason: error }
			}
		}
	}

	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))

	return results
}

/**
 * Maps items with at most `limit` concurrent calls. Failed items are logged and dropped.
 */
export async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = await mapLimitSettled(items, limit, fn)

	return results.flatMap((result) =>
		result.status === 'fulfilled' && result.value !== undefined ? [result.value] : [],
	)
}

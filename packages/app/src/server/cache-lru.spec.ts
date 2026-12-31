import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { pushFront, remove, store, sweepExpired, type Node } from './cache-lru'

function insert(key: string, hardExpiresAt: number): Node<unknown> {
	const node: Node<unknown> = {
		key,
		entry: { value: Promise.resolve(key), expiresAt: 0, hardExpiresAt, settled: true },
		prev: null,
		next: null,
	}

	store.set(key, node)
	pushFront(node)

	return node
}

function clear(): void {
	for (const node of store.values()) {
		remove(node)
	}

	store.clear()
}

describe('sweepExpired', () => {
	beforeEach(() => {
		clear()
		// The time of the last sweep outlives a spec file, so an earlier one can hold back the sweep under test.
		sweepExpired(0)
	})

	afterEach(clear)

	it('drops expired entries behind live entries and preserves refreshes in flight', () => {
		const now = 60_000
		insert('live', Infinity)
		insert('expired', 0)
		const refreshing = insert('refreshing', 0)
		refreshing.entry.refresh = Promise.resolve('new')

		sweepExpired(now)

		expect([...store.keys()]).toEqual(['live', 'refreshing'])
	})

	it('walks at most once a minute', () => {
		const now = 60_000
		sweepExpired(now)
		const expired = insert('expired-later', 0)
		let reads = 0
		Object.defineProperty(expired.entry, 'hardExpiresAt', {
			get() {
				reads += 1

				return 0
			},
		})

		sweepExpired(now + 59_999)
		expect(reads).toBe(0)
		expect(store.has('expired-later')).toBe(true)

		sweepExpired(now + 60_000)
		expect(reads).toBe(1)
		expect(store.has('expired-later')).toBe(false)
	})
})

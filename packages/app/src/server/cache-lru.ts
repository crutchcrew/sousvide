/* Bounded LRU list and maps behind `cached` (see `cache.ts`). */

export interface Entry<T> {
	value: Promise<T>
	expiresAt: number
	hardExpiresAt: number
	settled: boolean
	refresh?: Promise<T>
}

// ---------------------------------------------------------------------------
// Bounded LRU cache
// ---------------------------------------------------------------------------

export const LRU_MAX = 20_000

/**
 * Doubly-linked list node, held inside the Map value, so lookups are O(1).
 * Key is stored on the node so the eviction path can remove from the Map.
 */
export interface Node<T> {
	key: string
	entry: Entry<T>
	prev: Node<unknown> | null
	next: Node<unknown> | null
}

// Sentinel head (newest) and tail (oldest) make insertion/removal branch-free.
const head: Node<unknown> = {
	key: '',
	entry: { value: Promise.resolve(), expiresAt: 0, hardExpiresAt: 0, settled: true },
	prev: null,
	next: null,
}

const tail: Node<unknown> = {
	key: '',
	entry: { value: Promise.resolve(), expiresAt: 0, hardExpiresAt: 0, settled: true },
	prev: null,
	next: null,
}

head.next = tail

tail.prev = head

export const store = new Map<string, Node<unknown>>()

// In-flight work survives LRU eviction so a refresh cannot be duplicated for the same key.
export const pending = new Map<string, Promise<unknown>>()

export function remove(node: Node<unknown>): void {
	// oxlint-disable-next-line typescript/no-non-null-assertion
	node.prev!.next = node.next
	// oxlint-disable-next-line typescript/no-non-null-assertion
	node.next!.prev = node.prev
}

export function pushFront(node: Node<unknown>): void {
	node.next = head.next
	node.prev = head
	// oxlint-disable-next-line typescript/no-non-null-assertion
	head.next!.prev = node
	head.next = node
}

export function evictLru(): void {
	// oxlint-disable-next-line typescript/no-non-null-assertion
	const oldest = tail.prev!

	if (oldest === head) {
		return
	}

	remove(oldest)
	store.delete(oldest.key)
}

let lastSweepAt = -Infinity

export function sweepExpired(now: number): void {
	if (now >= lastSweepAt && now - lastSweepAt < 60_000) {
		return
	}

	lastSweepAt = now

	// TTLs differ, so live entries cannot end the walk early.
	let cursor = tail.prev

	while (cursor !== null && cursor !== head) {
		const { prev } = cursor

		if (cursor.entry.hardExpiresAt <= now && !cursor.entry.refresh) {
			remove(cursor)
			store.delete(cursor.key)
		}

		cursor = prev
	}
}

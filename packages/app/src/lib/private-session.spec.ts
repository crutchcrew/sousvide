import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import {
	endPrivateSession,
	isPrivateSession,
	isUnrecorded,
	markUnrecorded,
	onPrivateSession,
	startPrivateSession,
} from './private-session'

const KEY = 'sousvide_private'

function comeBackFromCache() {
	globalThis.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
}

describe('private session', () => {
	const stored = new Map<string, string>()
	let refuses = false
	let refusesReads = false
	let stop: (() => void) | null = null

	function write(change: () => void) {
		if (refuses) {
			throw new DOMException('Denied', 'SecurityError')
		}

		change()
	}

	beforeEach(() => {
		stored.clear()
		refuses = false
		refusesReads = false
		Object.defineProperty(globalThis, 'sessionStorage', {
			configurable: true,
			value: {
				getItem: (key: string) => {
					if (refusesReads) {
						throw new DOMException('Denied', 'SecurityError')
					}

					return stored.get(key) ?? null
				},
				setItem: (key: string, value: string) => {
					write(() => {
						stored.set(key, value)
					})
				},
				removeItem: (key: string) => {
					write(() => {
						stored.delete(key)
					})
				},
			},
		})
	})

	afterEach(() => {
		refuses = false
		endPrivateSession()
		stop?.()
		stop = null
		Reflect.deleteProperty(globalThis, 'sessionStorage')
	})

	it('starts and ends, and says so to who listens', () => {
		const seen: boolean[] = []

		stop = onPrivateSession((active) => {
			seen.push(active)
		})
		expect(startPrivateSession()).toBe(true)
		expect(isPrivateSession()).toBe(true)
		expect(stored.get(KEY)).toBe('on')
		expect(endPrivateSession()).toBe(true)
		expect(isPrivateSession()).toBe(false)
		expect(stored.has(KEY)).toBe(false)
		expect(seen).toEqual([false, true, false])
	})

	it('does not start when the browser refuses the storage', () => {
		refuses = true

		expect(startPrivateSession()).toBe(false)
		expect(isPrivateSession()).toBe(false)
	})

	it('goes on when the browser refuses to end it', () => {
		startPrivateSession()
		refuses = true

		expect(endPrivateSession()).toBe(false)
		expect(isPrivateSession()).toBe(true)
	})

	it('goes on when the site data is cleared under it', () => {
		startPrivateSession()
		stored.clear()

		expect(isPrivateSession()).toBe(true)
	})

	it('knows the unrecorded video only from its player, also after the session', () => {
		startPrivateSession()
		expect(isUnrecorded('first')).toBe(false)

		const unmarkFirst = markUnrecorded('first')

		endPrivateSession()
		expect(isUnrecorded('first')).toBe(true)
		expect(isUnrecorded('second')).toBe(false)

		const unmarkSecond = markUnrecorded('second')

		// The player that left late does not take the next one's mark.
		unmarkFirst()
		expect(isUnrecorded('second')).toBe(true)
		unmarkSecond()
		expect(isUnrecorded('second')).toBe(false)
	})

	it('stays as it was when the page comes back and the browser refuses the read', () => {
		const seen: boolean[] = []

		stop = onPrivateSession((active) => {
			seen.push(active)
		})
		refusesReads = true
		comeBackFromCache()
		expect(isPrivateSession()).toBe(false)
		startPrivateSession()
		comeBackFromCache()
		expect(isPrivateSession()).toBe(true)
		expect(seen).toEqual([false, false, true, true])

		// A read that works still ends it, as another page of the tab did.
		refusesReads = false
		stored.delete(KEY)
		comeBackFromCache()
		expect(isPrivateSession()).toBe(false)
	})

	it('takes the tab’s state when the page comes back from the back/forward cache', () => {
		const seen: boolean[] = []

		stop = onPrivateSession((active) => {
			seen.push(active)
		})
		stored.set(KEY, 'on')
		comeBackFromCache()
		expect(isPrivateSession()).toBe(true)
		stored.delete(KEY)
		comeBackFromCache()
		expect(seen).toEqual([false, true, false])
	})
})

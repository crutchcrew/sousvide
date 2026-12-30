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
		refusesReads = false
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

	it('records nothing, and says it does not know, when a page comes back and the read is refused', () => {
		for (const start of [startPrivateSession, endPrivateSession]) {
			const seen: [boolean, boolean][] = []

			start()
			refusesReads = true
			stop = onPrivateSession((active, unknown) => {
				seen.push([active, unknown])
			})
			comeBackFromCache()
			expect(isPrivateSession()).toBe(true)
			expect(seen.at(-1)).toEqual([true, true])

			// A read that works says it all again.
			refusesReads = false
			comeBackFromCache()
			expect(seen.at(-1)).toEqual([start === startPrivateSession, false])
			stop()
		}
	})

	it('ends the unknown state only when asked, and when the browser lets it', () => {
		refusesReads = true
		refuses = true
		stop = onPrivateSession(() => {
			// Listens for the page to come back.
		})
		comeBackFromCache()
		expect(endPrivateSession()).toBe(false)
		expect(isPrivateSession()).toBe(true)
		refuses = false
		expect(isPrivateSession()).toBe(true)
		expect(endPrivateSession()).toBe(true)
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

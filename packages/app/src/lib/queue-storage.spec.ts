import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { readAdhoc } from './queue-storage'

describe('readAdhoc', () => {
	const stored = new Map<string, string>()

	beforeEach(() => {
		stored.clear()
		Object.defineProperty(globalThis, 'sessionStorage', {
			configurable: true,
			value: {
				getItem: (key: string) => stored.get(key) ?? null,
				setItem: (key: string, value: string) => stored.set(key, value),
			},
		})
	})

	afterEach(() => {
		Reflect.deleteProperty(globalThis, 'sessionStorage')
	})

	const item = { id: 'firstVideo0', title: 'Title', channel: 'Channel', duration: 600 }

	it('returns the stored queue items', () => {
		stored.set(
			'sousvide_queue',
			JSON.stringify([item, { ...item, id: 'liveStream0', duration: null }]),
		)

		expect(readAdhoc()).toEqual([item, { ...item, id: 'liveStream0', duration: null }])
	})

	it('drops entries with mistyped fields or a malformed video id', () => {
		stored.set(
			'sousvide_queue',
			JSON.stringify([
				{ ...item, title: { text: 'Title' } },
				{ ...item, duration: '600' },
				{ ...item, id: 'short' },
				item,
			]),
		)

		expect(readAdhoc()).toEqual([item])
	})
})

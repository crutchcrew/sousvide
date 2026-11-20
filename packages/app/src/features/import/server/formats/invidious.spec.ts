import { describe, expect, it } from 'bun:test'

import { parseInvidious } from './invidious'

describe('Invidious import', () => {
	it('imports all sections, skips invalid IDs and preserves newest-first history', () => {
		const result = parseInvidious(
			{
				subscriptions: [`UC${'a'.repeat(22)}`, 'bad'],
				watch_history: ['abcdefghijk', 'bad', 'lmnopqrstuv'],
				playlists: [
					{ title: 'Music', description: 'ignored', videos: ['abcdefghijk', 'bad'] },
					{ videos: [] },
				],
				preferences: { theme: 'dark' },
			},
			10_000,
		)

		expect(result.subscriptions.items).toHaveLength(1)
		expect(result.subscriptions.skipped).toBe(1)
		expect(result.history.items.map((row) => row.watchedAt)).toEqual([10_000, 8000])
		expect(result.history.skipped).toBe(1)
		expect(result.playlists.items[0]?.videos).toEqual([{ videoId: 'abcdefghijk', addedAt: 10_000 }])
		expect(result.playlists.skipped).toBe(2)
	})
})

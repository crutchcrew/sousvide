import { describe, expect, it } from 'bun:test'

import { parseInvidious } from './invidious'

describe('Invidious import', () => {
	it('imports all sections, skips invalid IDs and reads the last watch as the newest', () => {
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
		expect(result.history.items.map((row) => row.watchedAt)).toEqual([8000, 10_000])
		expect(result.history.skipped).toBe(1)
		expect(result.playlists.items[0]?.videos).toEqual([{ videoId: 'abcdefghijk', addedAt: 10_000 }])
		expect(result.playlists.skipped).toBe(2)
	})
	it.each([
		['an Invidious export', { dark_mode: 'dark' }, ['newest_vid1', 'middle_vid1', 'oldest_vid1']],
		['a file without preferences', undefined, ['newest_vid1', 'middle_vid1', 'oldest_vid1']],
		['a TubeHaus export', {}, ['oldest_vid1', 'middle_vid1', 'newest_vid1']],
	])('reads the order of the history in %s', (_, preferences, newestFirst) => {
		const { history } = parseInvidious({
			subscriptions: [],
			watch_history: ['oldest_vid1', 'middle_vid1', 'newest_vid1'],
			preferences,
		})

		const byTime = history.items.toSorted((a, b) => b.watchedAt - a.watchedAt)

		expect(byTime.map(({ videoId }) => videoId)).toEqual(newestFirst)
	})
})

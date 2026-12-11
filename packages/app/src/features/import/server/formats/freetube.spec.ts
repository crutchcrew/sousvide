import { describe, expect, it } from 'bun:test'

import type { JsonValue } from '#/lib/json'

import { parseFreeTube } from './freetube'

const id = `UC${'a'.repeat(22)}`

describe('FreeTube import', () => {
	it('prefers All Channels and otherwise unions profiles', () => {
		const profiles: JsonValue[] = [
			{ name: 'Other', subscriptions: [{ id: `UC${'b'.repeat(22)}` }] },
			{ name: 'All Channels', subscriptions: [{ id, name: 'Channel' }, { id: 'bad' }] },
		]

		expect(parseFreeTube(profiles, 'profiles').subscriptions).toEqual({
			items: [{ channelId: id, title: 'Channel' }],
			skipped: 1,
		})
		expect(
			parseFreeTube([{ subscriptions: [{ id }] }, { subscriptions: [{ id }] }], 'profiles')
				.subscriptions.items,
		).toHaveLength(1)
	})

	it('parses playlists and history timestamps; skips unusable rows', () => {
		expect(
			parseFreeTube(
				[
					{
						playlistName: 'Music',
						videos: [{ videoId: 'abcdefghijk', timeAdded: 1000 }, { videoId: 'bad' }],
					},
				],
				'playlists',
			).playlists,
		).toMatchObject({
			items: [{ title: 'Music', videos: [{ videoId: 'abcdefghijk', addedAt: 1000 }] }],
			skipped: 1,
		})
		expect(
			parseFreeTube(
				[
					{ videoId: 'abcdefghijk', timeWatched: 2000, watchProgress: 20 },
					{ videoId: 'bad', timeWatched: 2000 },
					{ videoId: 'abcdefghijk', timeWatched: 'invalid' },
				],
				'history',
			).history,
		).toMatchObject({ items: [{ videoId: 'abcdefghijk', watchedAt: 2000 }], skipped: 2 })
	})
})

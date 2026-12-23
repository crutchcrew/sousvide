import { describe, expect, it, mock } from 'bun:test'

import { Parser } from 'youtubei.js'

import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoRawFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { loadPlaylistPage } from './playlist-page'

describe('loadPlaylistPage', () => {
	const { db } = createTestDb()

	/** A YouTube playlist: items 1 to 100, the first of them unplayable, then item 101. */
	function twoPages() {
		const items = Array.from({ length: 101 }, (_, index) =>
			Parser.parseItem(
				playlistVideoRawFactory
					.transient({
						videoId: `v${`${index + 1}`.padStart(10, '0')}`,
						position: index + 1,
						isPlayable: index > 0,
					})
					.build(),
			),
		)

		const second = youtubePlaylistFactory
			.transient({ totalItems: 101, items: items.slice(100) })
			.build()

		const first = youtubePlaylistFactory
			.transient({ totalItems: 101, items: items.slice(0, 100), next: second })
			.build()

		return {
			db,
			fetchPlaylist: mock().mockResolvedValue(first),
			fetchNext: mock().mockResolvedValue(second),
		}
	}

	it('loads Favorites from YouTube rather than the local library', async () => {
		const fetchPlaylist = mock().mockResolvedValue(
			youtubePlaylistFactory.transient({ title: 'Favorites' }).build(),
		)

		const id = 'FLBJycsmduvYEL83R_U4JriQ'
		expect(await loadPlaylistPage(null, id, null, { db, fetchPlaylist })).toMatchObject({
			kind: 'youtube',
			header: { title: 'Favorites' },
		})
		expect(fetchPlaylist).toHaveBeenCalledWith(id)
	})

	describe('with a YouTube playlist of two pages', () => {
		it('continues from the cursor of its own next link, without loading the playlist again', async () => {
			const deps = twoPages()
			const first = await loadPlaylistPage(null, 'PLround', null, deps)
			const older = new URLSearchParams(first.kind === 'youtube' ? (first.olderSearch ?? '') : '')

			expect(first.kind === 'youtube' && first.videos).toHaveLength(99)
			expect(older.get('list')).toBe('PLround')
			expect(await loadPlaylistPage(null, 'PLround', older.get('cursor'), deps)).toMatchObject({
				kind: 'youtube',
				videos: [{ id: 'v0000000101' }],
				olderSearch: null,
			})
			expect(deps.fetchPlaylist).toHaveBeenCalledTimes(1)
			expect(deps.fetchNext).toHaveBeenCalledTimes(1)
		})

		it('answers 400 for a malformed cursor', async () => {
			expect(await loadPlaylistPage(null, 'PLmalformed', 'abc', twoPages())).toEqual({
				kind: 'status',
				status: 400,
			})
		})
	})

	describe('with a built-in playlist', () => {
		it('resolves a bare prefix to the viewer’s own playlist', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create()
			db.insert(playlistsTable).values(systemPlaylists(aliceUser.id)).run()

			const page = await loadPlaylistPage(aliceUser, 'WL', null, { db })

			expect(page).toMatchObject({
				kind: 'local',
				id: systemPlaylistId(aliceUser.id, 'watch_later'),
				title: 'Watch later',
				olderSearch: null,
			})
		})

		it('asks a signed-out viewer to sign in', async () => {
			const page = await loadPlaylistPage(null, 'LL', null, { db })

			expect(page).toEqual({ kind: 'signin' })
		})

		it('returns 404 for another user’s full id', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create()
			const bobUser = await userRowFactory.transient({ db }).create()
			db.insert(playlistsTable).values(systemPlaylists(bobUser.id)).run()

			const page = await loadPlaylistPage(aliceUser, systemPlaylistId(bobUser.id, 'liked'), null, {
				db,
			})

			expect(page).toEqual({ kind: 'status', status: 404 })
		})
	})
})

import { describe, expect, it, mock } from 'bun:test'

import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { loadPlaylistPage } from './playlist-page'

describe('loadPlaylistPage', () => {
	const { db } = createTestDb()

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

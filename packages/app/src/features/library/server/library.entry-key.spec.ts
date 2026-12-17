/**
 * The playlist writers that skip a video already in the playlist skip only that: a conflict on any
 * other unique index, such as an `indexId` collision, throws and rolls back. Nothing makes the
 * random `indexId` collide on cue, so this file adds a unique index that a playlist's second entry
 * always breaks, the way a collision would.
 */

import { beforeAll, describe, expect, it } from 'bun:test'

import { Parser } from 'youtubei.js'

import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoRawFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { brokenConstraint, rejectedConstraint } from '#tests/helpers/constraint'
import { createTestDb } from '#tests/setup/db'

import { addToPlaylist, createPlaylist, recordWatch } from './library'
import { getRating, rateVideo } from './ratings'

const { sqlite, db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const FIRST = 'first000001'

const SECOND = 'second00001'

function videoIds(playlistId: string): string[] {
	return sqlite
		.query<{ videoId: string }, [string]>(
			'SELECT videoId FROM playlist_videos WHERE playlistId = ? ORDER BY videoId',
		)
		.all(playlistId)
		.map((row) => row.videoId)
}

const BROKEN = "UNIQUE constraint failed: index 'one_entry_a_playlist'"

function playlistCount(): number {
	return sqlite.query<{ n: number }, []>('SELECT count(*) AS n FROM playlists').get()?.n ?? 0
}

describe('playlist writers on a conflict other than the video being there', () => {
	beforeAll(async () => {
		db.insert(playlistsTable).values(systemPlaylists(alice.id)).run()

		for (const id of [FIRST, SECOND]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- two rows, in order
			await videoFactory.transient({ db }).create({ id })
		}

		sqlite.run(
			'CREATE UNIQUE INDEX one_entry_a_playlist ON playlist_videos (playlistId, substr(indexId, 1, 0))',
		)
	})

	it('addToPlaylist throws, and still skips a video already in the playlist', () => {
		const watchLater = systemPlaylistId(alice.id, 'watch_later')

		addToPlaylist(watchLater, FIRST, db)

		expect(
			brokenConstraint(() => {
				addToPlaylist(watchLater, SECOND, db)
			}),
		).toBe(BROKEN)
		expect([addToPlaylist(watchLater, FIRST, db), videoIds(watchLater)]).toEqual([false, [FIRST]])
	})

	it('recordWatch throws instead of losing the watch', () => {
		const history = systemPlaylistId(alice.id, 'history')

		recordWatch(alice, FIRST, db)

		expect(
			brokenConstraint(() => {
				recordWatch(alice, SECOND, db)
			}),
		).toBe(BROKEN)
		expect(videoIds(history)).toEqual([FIRST])
	})

	it('rateVideo throws and keeps no like without its Liked entry', () => {
		rateVideo(alice.id, FIRST, 1, db)

		expect(
			brokenConstraint(() => {
				rateVideo(alice.id, SECOND, 1, db)
			}),
		).toBe(BROKEN)
		expect([
			getRating(alice.id, SECOND, db),
			videoIds(systemPlaylistId(alice.id, 'liked')),
		]).toEqual([0, [FIRST]])
	})

	it('a copy of a YouTube playlist fails whole instead of coming out short', async () => {
		const source = youtubePlaylistFactory
			.transient({
				title: 'Pair',
				items: [FIRST, SECOND].map((videoId) =>
					Parser.parseItem(playlistVideoRawFactory.transient({ videoId }).build()),
				),
			})
			.build()

		const before = playlistCount()

		const copy = createPlaylist(
			alice,
			{ source: 'PLpair00000000001' },
			{ db, fetchPlaylist: async () => source },
		)

		expect([await rejectedConstraint(copy), playlistCount()]).toEqual([BROKEN, before])
	})
})

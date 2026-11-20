/** `addVideo`, `removeVideo` and `clearPlaylist`; `library.move.spec.ts` covers `moveVideo`. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { playlistFactory } from '#tests/factories/playlist'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { refusal, rejection } from '#tests/helpers/refusal'
import { createTestDb } from '#tests/setup/db'

import { addVideo, clearPlaylist, removeVideo } from './library'
import { readPlaylistHead } from './playlist'
import { listPlaylistEntries } from './playlist-entries'
import { getRating } from './ratings'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

const alice = userFactory.build({ id: aliceRow.id })

const bob = userFactory.build({ id: bobRow.id })

const quietAlice = userFactory.build({
	id: alice.id,
	preferences: { ...alice.preferences, watchHistory: false },
})

const aliceWatchLaterId = systemPlaylistId(alice.id, 'watch_later')

/** YouTube is never asked: every video the specs add is already stored. */
async function noFetch(): Promise<object> {
	await Promise.resolve()

	return {}
}

async function failingFetch(): Promise<never> {
	await Promise.resolve()

	throw new Error('YouTube is down')
}

const deps = { db, fetchVideo: noFetch }

function order(playlistId: string): string[] {
	return listPlaylistEntries(playlistId, {}, db).entries.map((entry) => entry.videoId)
}

describe('library video commands', () => {
	beforeAll(async () => {
		for (const row of [...systemPlaylists(alice.id), ...systemPlaylists(bob.id)]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Six rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'alicepublic', userId: alice.id, title: 'Public', privacy: 'public' })

		await playlistFactory
			.transient({ db })
			.create({ id: 'aliceprivate', userId: alice.id, title: 'Private' })

		for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Four rows.
			await videoFactory.transient({ db }).create({ id })
		}
	})

	describe('addVideo', () => {
		beforeAll(async () => {
			await playlistFactory
				.transient({ db })
				.create({ id: 'aliceadds', userId: alice.id, title: 'Adds' })
		})

		it('adds at the top and answers the entry, as added', async () => {
			await addVideo(alice, { playlistId: 'aliceadds', videoId: 'aaaaaaaaaaa' }, deps)

			const { playlist, entry, added } = await addVideo(
				alice,
				{ playlistId: 'aliceadds', videoId: 'bbbbbbbbbbb' },
				deps,
			)

			expect([playlist.id, entry.videoId, added, order('aliceadds')]).toEqual([
				'aliceadds',
				'bbbbbbbbbbb',
				true,
				['bbbbbbbbbbb', 'aaaaaaaaaaa'],
			])
		})

		it('leaves a video that is already in the playlist where it is, and says it added nothing', async () => {
			const { added } = await addVideo(
				alice,
				{ playlistId: 'aliceadds', videoId: 'aaaaaaaaaaa' },
				deps,
			)

			expect([added, order('aliceadds'), readPlaylistHead('aliceadds', db)?.videoCount]).toEqual([
				false,
				['bbbbbbbbbbb', 'aaaaaaaaaaa'],
				2,
			])
		})

		it('sets the rating to 1 on LL, as a like does', async () => {
			await addVideo(alice, { playlistId: 'LL', videoId: 'aaaaaaaaaaa' }, deps)

			expect(getRating(alice.id, 'aaaaaaaaaaa', db)).toBe(1)
		})

		it('records a watch on HL, and a repeat moves the video back to the top without adding it', async () => {
			const first = await addVideo(alice, { playlistId: 'HL', videoId: 'aaaaaaaaaaa' }, deps)

			await addVideo(alice, { playlistId: 'HL', videoId: 'bbbbbbbbbbb' }, deps)

			const repeat = await addVideo(alice, { playlistId: 'HL', videoId: 'aaaaaaaaaaa' }, deps)

			expect([first.added, repeat.added, order(systemPlaylistId(alice.id, 'history'))]).toEqual([
				true,
				false,
				['aaaaaaaaaaa', 'bbbbbbbbbbb'],
			])
		})

		it('answers 409 on HL while watch history is off', async () => {
			expect(
				await rejection(addVideo(quietAlice, { playlistId: 'HL', videoId: 'ccccccccccc' }, deps)),
			).toEqual({ status: 409, code: 'WATCH_HISTORY_OFF' })
		})

		it('still adds a stored video when YouTube fails', async () => {
			await addVideo(
				alice,
				{ playlistId: 'aliceadds', videoId: 'ccccccccccc' },
				{ db, fetchVideo: failingFetch },
			)

			expect(order('aliceadds')[0]).toBe('ccccccccccc')
		})

		it('answers 404 for a video the server does not know and YouTube will not give', async () => {
			expect(
				await rejection(
					addVideo(
						alice,
						{ playlistId: 'aliceadds', videoId: 'zzzzzzzzzzz' },
						{ db, fetchVideo: failingFetch },
					),
				),
			).toEqual({ status: 404, code: 'VIDEO_NOT_FOUND' })
		})

		it.each([
			['a raw system playlist id', aliceWatchLaterId, { status: 404, code: 'PLAYLIST_NOT_FOUND' }],
			['a private playlist id', 'aliceprivate', { status: 404, code: 'PLAYLIST_NOT_FOUND' }],
			['a public playlist id', 'alicepublic', { status: 403, code: 'FORBIDDEN' }],
		])("never writes to another user's playlist through %s", async (_, playlistId, expected) => {
			expect([
				await rejection(addVideo(bob, { playlistId, videoId: 'ddddddddddd' }, deps)),
				order(playlistId),
			]).toEqual([expected, []])
		})

		it("writes an alias to the caller's own playlist, never another user's", async () => {
			await addVideo(bob, { playlistId: 'WL', videoId: 'ddddddddddd' }, deps)

			expect([order(aliceWatchLaterId), order(systemPlaylistId(bob.id, 'watch_later'))]).toEqual([
				[],
				['ddddddddddd'],
			])
		})
	})

	describe('removeVideo', () => {
		it('removes the video, and a repeat is not an error', async () => {
			await addVideo(alice, { playlistId: 'WL', videoId: 'aaaaaaaaaaa' }, deps)
			removeVideo(alice, { playlistId: 'WL', videoId: 'aaaaaaaaaaa' }, db)
			removeVideo(alice, { playlistId: 'WL', videoId: 'aaaaaaaaaaa' }, db)

			expect(order(aliceWatchLaterId)).toEqual([])
		})

		it('clears the like on LL', async () => {
			await addVideo(alice, { playlistId: 'LL', videoId: 'bbbbbbbbbbb' }, deps)
			removeVideo(alice, { playlistId: 'LL', videoId: 'bbbbbbbbbbb' }, db)

			expect(getRating(alice.id, 'bbbbbbbbbbb', db)).toBe(0)
		})

		it("refuses another user's playlist and leaves it as it was", async () => {
			await addVideo(alice, { playlistId: 'alicepublic', videoId: 'aaaaaaaaaaa' }, deps)

			expect([
				refusal(() => {
					removeVideo(bob, { playlistId: 'alicepublic', videoId: 'aaaaaaaaaaa' }, db)
				}),
				refusal(() => {
					removeVideo(bob, { playlistId: 'aliceprivate', videoId: 'aaaaaaaaaaa' }, db)
				}),
				order('alicepublic'),
			]).toEqual([
				{ status: 403, code: 'FORBIDDEN' },
				{ status: 404, code: 'PLAYLIST_NOT_FOUND' },
				['aaaaaaaaaaa'],
			])
		})
	})

	describe('clearPlaylist', () => {
		it('empties the playlist and its count', async () => {
			await playlistFactory
				.transient({ db })
				.create({ id: 'aliceclears', userId: alice.id, title: 'Clears' })

			await addVideo(alice, { playlistId: 'aliceclears', videoId: 'aaaaaaaaaaa' }, deps)
			await addVideo(alice, { playlistId: 'aliceclears', videoId: 'bbbbbbbbbbb' }, deps)
			clearPlaylist(alice, 'aliceclears', db)

			expect([order('aliceclears'), readPlaylistHead('aliceclears', db)?.videoCount]).toEqual([
				[],
				0,
			])
		})

		it('clears every like with LL', async () => {
			await addVideo(alice, { playlistId: 'LL', videoId: 'ccccccccccc' }, deps)
			await addVideo(alice, { playlistId: 'LL', videoId: 'ddddddddddd' }, deps)
			clearPlaylist(alice, 'LL', db)

			expect([
				getRating(alice.id, 'ccccccccccc', db),
				getRating(alice.id, 'ddddddddddd', db),
			]).toEqual([0, 0])
		})

		it("refuses another user's playlist and leaves it as it was", () => {
			expect([
				refusal(() => {
					clearPlaylist(bob, 'alicepublic', db)
				}),
				order('alicepublic'),
			]).toEqual([{ status: 403, code: 'FORBIDDEN' }, ['aaaaaaaaaaa']])
		})
	})
})

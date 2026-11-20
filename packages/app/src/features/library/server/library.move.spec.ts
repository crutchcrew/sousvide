/** `moveVideo`; `library.videos.spec.ts` covers the other writes to a playlist's videos. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { systemPlaylists } from '#/server/db/schema/library'
import { playlistFactory } from '#tests/factories/playlist'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { refusal } from '#tests/helpers/refusal'
import { createTestDb } from '#tests/setup/db'

import { addVideo, moveVideo } from './library'
import { listPlaylistEntries } from './playlist-entries'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

const alice = userFactory.build({ id: aliceRow.id })

const bob = userFactory.build({ id: bobRow.id })

/** YouTube is never asked: every video the specs add is already stored. */
async function noFetch(): Promise<object> {
	await Promise.resolve()

	return {}
}

function order(playlistId: string): string[] {
	return listPlaylistEntries(playlistId, {}, db).entries.map((entry) => entry.videoId)
}

describe('moveVideo', () => {
	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'alicemoves', userId: alice.id, title: 'Moves' })

		// Added oldest first, so the list reads d, c, b, a from the top.
		for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each add goes above the one before.
			await videoFactory.transient({ db }).create({ id })
			// oxlint-disable-next-line eslint/no-await-in-loop
			await addVideo(alice, { playlistId: 'alicemoves', videoId: id }, { db, fetchVideo: noFetch })
		}
	})

	it('moves a video to just below another and answers the entry', () => {
		const { entry } = moveVideo(
			alice,
			{ playlistId: 'alicemoves', videoId: 'ddddddddddd', after: 'bbbbbbbbbbb' },
			db,
		)

		expect([entry.videoId, order('alicemoves')]).toEqual([
			'ddddddddddd',
			['ccccccccccc', 'bbbbbbbbbbb', 'ddddddddddd', 'aaaaaaaaaaa'],
		])
	})

	it('moves a video to the top for null', () => {
		moveVideo(alice, { playlistId: 'alicemoves', videoId: 'aaaaaaaaaaa', after: null }, db)

		expect(order('alicemoves')).toEqual([
			'aaaaaaaaaaa',
			'ccccccccccc',
			'bbbbbbbbbbb',
			'ddddddddddd',
		])
	})

	it('moves a video to the bottom, below the last', () => {
		moveVideo(alice, { playlistId: 'alicemoves', videoId: 'aaaaaaaaaaa', after: 'ddddddddddd' }, db)

		expect(order('alicemoves')).toEqual([
			'ccccccccccc',
			'bbbbbbbbbbb',
			'ddddddddddd',
			'aaaaaaaaaaa',
		])
	})

	it('keeps the order when the video already follows `after`', () => {
		moveVideo(alice, { playlistId: 'alicemoves', videoId: 'bbbbbbbbbbb', after: 'ccccccccccc' }, db)

		expect(order('alicemoves')).toEqual([
			'ccccccccccc',
			'bbbbbbbbbbb',
			'ddddddddddd',
			'aaaaaaaaaaa',
		])
	})

	it('answers 400 on HL, whose order is recency', () => {
		expect(
			refusal(() => {
				moveVideo(alice, { playlistId: 'HL', videoId: 'aaaaaaaaaaa', after: null }, db)
			}),
		).toEqual({ status: 400, code: 'PLAYLIST_ORDER_FIXED' })
	})

	it('answers 400 for a video placed after itself', () => {
		expect(
			refusal(() => {
				moveVideo(
					alice,
					{ playlistId: 'alicemoves', videoId: 'aaaaaaaaaaa', after: 'aaaaaaaaaaa' },
					db,
				)
			}),
		).toEqual({ status: 400, code: 'INVALID_AFTER' })
	})

	it.each([
		['the video', 'zzzzzzzzzzz', 'aaaaaaaaaaa'],
		['`after`', 'aaaaaaaaaaa', 'zzzzzzzzzzz'],
	])('answers 404 when %s is not in the playlist', (_, videoId, after) => {
		expect(
			refusal(() => {
				moveVideo(alice, { playlistId: 'alicemoves', videoId, after }, db)
			}),
		).toEqual({ status: 404, code: 'VIDEO_NOT_IN_PLAYLIST' })
	})

	it("refuses another user's playlist and leaves its order", () => {
		const before = order('alicemoves')

		expect([
			refusal(() => {
				moveVideo(bob, { playlistId: 'alicemoves', videoId: 'aaaaaaaaaaa', after: null }, db)
			}),
			order('alicemoves'),
		]).toEqual([{ status: 404, code: 'PLAYLIST_NOT_FOUND' }, before])
	})
})

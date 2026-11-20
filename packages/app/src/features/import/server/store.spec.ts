import { beforeEach, describe, expect, it } from 'bun:test'

import { and, asc, eq } from 'drizzle-orm'
import { generateKeyBetween } from 'fractional-indexing'

import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylistId,
	systemPlaylists,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'

import { historyEntry } from './formats/common'
import { importHistory, importPlaylists } from './store'

/** The playlist as it is listed: the smallest rank first. */
function ranked(playlistId: string) {
	return db
		.select({ videoId: playlistVideosTable.videoId, rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.all()
}

function order(playlistId: string): string[] {
	return ranked(playlistId).map((row) => row.videoId)
}

function customPlaylistId(userId: string, title: string): string {
	return (
		db
			.select({ id: playlistsTable.id })
			.from(playlistsTable)
			.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, title)))
			.get()?.id ?? ''
	)
}

describe('import store', () => {
	// The default database outlives a run, so every spec gets a fresh user.
	let userId = ''

	beforeEach(async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		userId = user.id
		db.insert(playlistsTable).values(systemPlaylists(userId)).run()
	})

	describe('importHistory', () => {
		it('interleaves imported watches with the stored ones by watch time', async () => {
			await importHistory(userId, [
				historyEntry('hist0000001', 1000),
				historyEntry('hist0000003', 3000),
			])
			await importHistory(userId, [
				historyEntry('hist0000002', 2000),
				historyEntry('hist0000004', 4000),
			])

			expect(order(systemPlaylistId(userId, 'history'))).toEqual([
				'hist0000004',
				'hist0000003',
				'hist0000002',
				'hist0000001',
			])
		})

		it('moves a known video up when the import holds a later watch of it', async () => {
			await importHistory(userId, [
				historyEntry('hist0000001', 1000),
				historyEntry('hist0000002', 2000),
			])
			await importHistory(userId, [historyEntry('hist0000001', 3000)])

			expect(order(systemPlaylistId(userId, 'history'))).toEqual(['hist0000001', 'hist0000002'])
		})

		it('keeps the order across transaction chunks, with distinct valid keys', async () => {
			const entries = Array.from({ length: 450 }, (_, index) =>
				historyEntry(`h${String(index).padStart(10, '0')}`, 1000 + index),
			)

			// Shuffled by a fixed stride, so the insertion order is not the watch order.
			await importHistory(
				userId,
				entries.map((_, index) => entries[(index * 7) % entries.length]),
			)

			const rows = ranked(systemPlaylistId(userId, 'history'))

			expect([
				rows.map((row) => row.videoId),
				new Set(rows.map((row) => row.rank)).size,
				// A key above the first exists: the next watch can go on top.
				generateKeyBetween(null, rows[0]?.rank) < (rows[0]?.rank ?? ''),
			]).toEqual([entries.map((entry) => entry.videoId).toReversed(), 450, true])
		})
	})

	describe('importPlaylists', () => {
		it('puts new videos on top, the most recently added first, and leaves the stored order alone', async () => {
			await importPlaylists(userId, [
				{
					title: 'Road trip',
					kind: null,
					videos: [
						{ videoId: 'list0000001', addedAt: 1000 },
						{ videoId: 'list0000002', addedAt: 2000 },
					],
				},
			])

			const playlistId = customPlaylistId(userId, 'Road trip')

			// A manual order: the older video is moved to the top.
			db.update(playlistVideosTable)
				.set({ rank: generateKeyBetween(null, ranked(playlistId)[0]?.rank) })
				.where(
					and(
						eq(playlistVideosTable.playlistId, playlistId),
						eq(playlistVideosTable.videoId, 'list0000001'),
					),
				)
				.run()

			const counts = await importPlaylists(userId, [
				{
					title: 'Road trip',
					kind: null,
					videos: [
						{ videoId: 'list0000003', addedAt: 3000 },
						{ videoId: 'list0000002', addedAt: 2000 },
						{ videoId: 'list0000004', addedAt: 4000 },
					],
				},
			])

			expect([counts, order(playlistId)]).toEqual([
				{ playlists: 1, added: 2, existing: 1 },
				['list0000004', 'list0000003', 'list0000001', 'list0000002'],
			])
		})

		it('lists a long playlist newest first across transaction chunks, with distinct keys', async () => {
			const videos = Array.from({ length: 450 }, (_, index) => ({
				videoId: `l${String(index).padStart(10, '0')}`,
				addedAt: 1000 + index,
			}))

			await importPlaylists(userId, [{ title: 'Long', kind: null, videos }])

			const rows = ranked(customPlaylistId(userId, 'Long'))

			expect([rows.map((row) => row.videoId), new Set(rows.map((row) => row.rank)).size]).toEqual([
				videos.map((video) => video.videoId).toReversed(),
				450,
			])
		})

		it('likes every video imported into Liked videos', async () => {
			await importPlaylists(userId, [
				{
					title: 'Liked videos',
					kind: 'liked',
					videos: [{ videoId: 'like0000001', addedAt: 1000 }],
				},
			])

			expect(
				db
					.select({ videoId: videoRatingsTable.videoId, value: videoRatingsTable.value })
					.from(videoRatingsTable)
					.where(eq(videoRatingsTable.userId, userId))
					.all(),
			).toEqual([{ videoId: 'like0000001', value: 1 }])
		})
	})
})

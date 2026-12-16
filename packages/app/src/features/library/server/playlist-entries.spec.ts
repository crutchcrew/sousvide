import { beforeAll, describe, expect, it } from 'bun:test'

import { systemPlaylistId } from '#/server/db/schema/library'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import {
	entryIndex,
	entryVideoId,
	listPlaylistEntries,
	readPlaylistEntry,
} from './playlist-entries'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const mixes = await playlistFactory
	.transient({ db })
	.create({ id: 'mixes', userId: alice.id, title: 'Mixes', privacy: 'public' })

const forgetful = userFactory.build({
	id: alice.id,
	preferences: { ...alice.preferences, savePlayerPosition: false },
})

const historyId = systemPlaylistId(alice.id, 'history')

describe('listPlaylistEntries', () => {
	beforeAll(async () => {
		await videoFactory.transient({ db }).create({
			id: 'aaaaaaaaaaa',
			title: 'First',
			duration: 90,
			views: 1234,
			publishedAt: new Date(Date.UTC(2026, 0, 2)),
			scheduledAt: new Date(Date.UTC(2026, 0, 3)),
			startedAt: new Date(Date.UTC(2026, 0, 4)),
			membersOnly: true,
			updatedAt: new Date(Date.UTC(2026, 0, 5)),
		})

		await playlistVideoFactory.transient({ db }).create({
			playlistId: mixes.id,
			videoId: 'aaaaaaaaaaa',
			rank: 'a1',
			indexId: '0123456789ABCDEF',
			addedAt: new Date(Date.UTC(2026, 0, 6)),
			progress: 7,
		})

		await playlistFactory
			.transient({ db })
			.create({ id: historyId, userId: alice.id, kind: 'history', title: 'History' })

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: historyId, videoId: 'aaaaaaaaaaa', progress: 42 })
	})

	it("carries a history row's video fields and its own progress without a viewer", () => {
		expect(listPlaylistEntries(mixes.id, {}, db)).toEqual({
			entries: [
				{
					videoId: 'aaaaaaaaaaa',
					rank: 'a1',
					indexId: '0123456789ABCDEF',
					title: 'First',
					channelId: null,
					channelTitle: null,
					duration: 90,
					type: 'video',
					views: 1234,
					publishedAt: new Date(Date.UTC(2026, 0, 2)),
					scheduledAt: new Date(Date.UTC(2026, 0, 3)),
					startedAt: new Date(Date.UTC(2026, 0, 4)),
					membersOnly: true,
					unavailable: false,
					addedAt: new Date(Date.UTC(2026, 0, 6)),
					updatedAt: new Date(Date.UTC(2026, 0, 5)),
					progress: 7,
				},
			],
			nextCursor: null,
		})
	})

	it("attaches the viewer's history progress", () => {
		expect(listPlaylistEntries(mixes.id, { viewer: alice }, db).entries).toMatchObject([
			{ videoId: 'aaaaaaaaaaa', progress: 42 },
		])
	})

	it('nulls the progress when the viewer does not save player positions', () => {
		expect(listPlaylistEntries(mixes.id, { viewer: forgetful }, db).entries).toMatchObject([
			{ progress: null },
		])
	})

	it('gives a guest no progress', () => {
		expect(listPlaylistEntries(mixes.id, { viewer: null }, db).entries).toMatchObject([
			{ progress: null },
		])
	})

	it('skips an offset of entries, as an Invidious page does', () => {
		expect(listPlaylistEntries(mixes.id, { offset: 1 }, db)).toEqual({
			entries: [],
			nextCursor: null,
		})
	})

	describe('readPlaylistEntry', () => {
		it('reads one entry as the list gives it', () => {
			expect(readPlaylistEntry(mixes.id, 'aaaaaaaaaaa', { viewer: alice, db })).toEqual(
				listPlaylistEntries(mixes.id, { viewer: alice }, db).entries[0] ?? null,
			)
		})

		it('nulls the progress when the viewer does not save player positions', () => {
			expect(readPlaylistEntry(mixes.id, 'aaaaaaaaaaa', { viewer: forgetful, db })).toMatchObject({
				progress: null,
			})
		})

		it('is null for a video that is not in the playlist', () => {
			expect(readPlaylistEntry(mixes.id, 'bbbbbbbbbbb', { db })).toBeNull()
		})
	})

	describe('entryIndex', () => {
		it('counts the entries above a rank', () => {
			expect([
				entryIndex(mixes.id, 'a0', db),
				entryIndex(mixes.id, 'a1', db),
				entryIndex(mixes.id, 'a2', db),
			]).toEqual([0, 0, 1])
		})
	})

	describe('entryVideoId', () => {
		it('finds the video of the entry with an index id', () => {
			expect(entryVideoId(mixes.id, '0123456789ABCDEF', db)).toBe('aaaaaaaaaaa')
		})

		it('is null for an id no entry of the playlist has, its rank included', () => {
			expect([
				entryVideoId(mixes.id, 'FEDCBA9876543210', db),
				entryVideoId(mixes.id, 'a1', db),
				entryVideoId(historyId, '0123456789ABCDEF', db),
			]).toEqual([null, null, null])
		})
	})
})

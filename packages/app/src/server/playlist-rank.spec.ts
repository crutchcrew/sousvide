import { beforeAll, describe, expect, it } from 'bun:test'

import { asc, eq } from 'drizzle-orm'

import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { playlistVideosTable } from './db/schema/library'
import { rankAtTop, rankBetween, ranksAtTop, rankSequence, rerankByAddedAt } from './playlist-rank'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

function ranked(playlistId: string) {
	return db
		.select({ videoId: playlistVideosTable.videoId, rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
}

describe('playlist rank', () => {
	beforeAll(async () => {
		await playlistFactory.transient({ db }).create({ id: 'empty', userId: aliceRow.id })
		await playlistFactory.transient({ db }).create({ id: 'filled', userId: aliceRow.id })
		await playlistFactory.transient({ db }).create({ id: 'watched', userId: aliceRow.id })

		for (const [index, id] of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].entries()) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await videoFactory.transient({ db }).create({ id })

			// oxlint-disable-next-line eslint/no-await-in-loop
			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: 'filled', videoId: id, rank: `d000${index + 1}` })

			// Watched a, then b twice at the same time as c: ties fall back to the video id.
			// oxlint-disable-next-line eslint/no-await-in-loop
			await playlistVideoFactory.transient({ db }).create({
				playlistId: 'watched',
				videoId: id,
				rank: 'a0',
				addedAt: new Date(index === 0 ? 1000 : 2000),
			})
		}
	})

	describe('rankAtTop', () => {
		it('starts an empty playlist with the first key', () => {
			expect(rankAtTop('empty', db)).toBe('a0')
		})

		it('gives a key above the first entry', () => {
			expect(rankAtTop('filled', db)).toBe('d0000')
		})
	})

	describe('ranksAtTop', () => {
		it('gives distinct ascending keys, all above the first entry', () => {
			expect(ranksAtTop('filled', 3, db)).toEqual(['czzy', 'czzz', 'd0000'])
		})

		it('gives none for a count of 0', () => {
			expect(ranksAtTop('filled', 0, db)).toEqual([])
		})
	})

	describe('rankBetween', () => {
		it.each([
			{ place: 'two neighbours', above: 'd0001', below: 'd0002', expected: 'd0001V' },
			{ place: 'the bottom', above: 'd0003', below: null, expected: 'd0004' },
			{ place: 'the top', above: null, below: 'd0001', expected: 'd0000' },
			{ place: 'an empty playlist', above: null, below: null, expected: 'a0' },
		])('gives a key for $place', ({ above, below, expected }) => {
			expect(rankBetween(above, below)).toBe(expected)
		})
	})

	describe('rankSequence', () => {
		it('gives ascending keys for a new playlist', () => {
			const ranks = rankSequence(5000)

			expect([ranks.length, new Set(ranks).size, ranks.toSorted()]).toEqual([5000, 5000, ranks])
		})
	})

	describe('rerankByAddedAt', () => {
		it("ranks the newest first with the migration's keys, ties by video id", () => {
			rerankByAddedAt('watched', db)

			expect(ranked('watched')).toEqual([
				{ videoId: 'bbbbbbbbbbb', rank: 'd0001' },
				{ videoId: 'ccccccccccc', rank: 'd0002' },
				{ videoId: 'aaaaaaaaaaa', rank: 'd0003' },
			])
		})

		it('leaves every other playlist alone', () => {
			expect(ranked('filled').map((row) => row.rank)).toEqual(['d0001', 'd0002', 'd0003'])
		})
	})
})

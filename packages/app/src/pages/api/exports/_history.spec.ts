import { describe, expect, it } from 'bun:test'

import { and, eq } from 'drizzle-orm'

import { readHistoryByTime } from '#/features/export/server/library'
import { db } from '#/server/db'
import { playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'

import { newUser } from '../imports/_fixtures'
import { fill } from './_fixtures'

function entry(historyId: string, videoId: string) {
	return and(
		eq(playlistVideosTable.playlistId, historyId),
		eq(playlistVideosTable.videoId, videoId),
	)
}

describe('history by time', () => {
	it('has a fixed order both ways, whatever the ids and the order of the list', async () => {
		const { id } = await newUser()
		fill(systemPlaylistId(id, 'history'), [
			{ id: 'timeorder_c', at: 20, progress: 7, progressAt: 21 },
			{ id: 'timeorder_a', at: 10 },
			{ id: 'timeorder_d', at: 30 },
			{ id: 'timeorder_b', at: 20 },
		])

		const newest = [...readHistoryByTime(id, 'newest')].flat()
		const oldest = [...readHistoryByTime(id, 'oldest')].flat()

		expect(newest.map(({ videoId }) => videoId)).toEqual([
			'timeorder_d',
			'timeorder_c',
			'timeorder_b',
			'timeorder_a',
		])
		expect(newest[1]).toMatchObject({ watchedAt: new Date(20), progress: 7 })
		expect(oldest).toEqual(newest.toReversed())
	})

	it('keeps a video watched during the download in its place, and leaves out a removed one', async () => {
		const { id } = await newUser()
		const historyId = systemPlaylistId(id, 'history')

		const ids = Array.from({ length: 1200 }, (_, n) => `during${`${n}`.padStart(5, '0')}`)
		fill(
			historyId,
			ids.map((videoId, n) => ({ id: videoId, at: 10_000 - n })),
		)

		const pages = readHistoryByTime(id, 'newest')
		const [first = []] = [pages.next().value]

		db.update(playlistVideosTable)
			.set({ rank: 'Zz', addedAt: new Date(20_000) })
			.where(entry(historyId, ids[1100]))
			.run()
		db.delete(playlistVideosTable).where(entry(historyId, ids[1101])).run()

		const watches = [...first, ...[...pages].flat()]

		expect(watches.map(({ videoId }) => videoId)).toEqual(ids.toSpliced(1101, 1))
		expect(watches[1100].watchedAt).toEqual(new Date(8900))
	})
})

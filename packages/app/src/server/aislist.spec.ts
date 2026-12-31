import { beforeEach, describe, expect, it, setSystemTime } from 'bun:test'

import { bundledAislist, toCsv } from '@sousvide/aislist'

import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { createTestDb } from '#tests/setup/db'

import { aislistChannelIds, clearAislistCache, isAislistChannel, syncAislist } from './aislist'
import { aislistChannelsTable } from './db/schema/aislist'

const { db, sqlite } = createTestDb()

const listRows = aislistChannelRowFactory.buildList(1000)

function csvOf(rows: { channelId: string; handle: string | null }[]): string {
	return toCsv(
		rows.map((row) => ({ handle: row.handle ?? row.channelId, channelId: row.channelId })),
	)
}

function respondWith(body: string, status = 200): () => Promise<Response> {
	return async () => new Response(await Promise.resolve(body), { status })
}

describe('aislist', () => {
	beforeEach(() => {
		db.delete(aislistChannelsTable).run()
		clearAislistCache()
	})

	describe('syncAislist', () => {
		it('writes no rows when the list is unchanged', async () => {
			const fetch = respondWith(csvOf(listRows))
			await syncAislist({ db, fetch })
			const before = sqlite.query('SELECT total_changes()').get()

			const result = await syncAislist({ db, fetch })

			expect(sqlite.query('SELECT total_changes()').get()).toEqual(before)
			expect(result).toEqual({ total: 1000, inserted: 0, removed: 0, source: 'download' })
		})

		it('stores every channel of the downloaded list', async () => {
			const result = await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })
			const stored = db.select().from(aislistChannelsTable).all()

			expect(result).toEqual({ total: 1000, inserted: 1000, removed: 0, source: 'download' })
			expect(stored).toHaveLength(1000)
			expect(stored.find((row) => row.channelId === listRows[0].channelId)).toMatchObject({
				handle: listRows[0].handle,
			})
		})

		it('removes channels that left the list and keeps the others', async () => {
			const [leaver, ...stayers] = listRows
			const newcomer = aislistChannelRowFactory.build()

			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })
			const result = await syncAislist({ db, fetch: respondWith(csvOf([...stayers, newcomer])) })

			const storedIds = db
				.select()
				.from(aislistChannelsTable)
				.all()
				.map((row) => row.channelId)

			expect(result).toEqual({ total: 1000, inserted: 1, removed: 1, source: 'download' })
			expect(storedIds).toHaveLength(1000)
			expect(storedIds).not.toContain(leaver.channelId)
			expect(storedIds).toContain(newcomer.channelId)
			expect(storedIds).toContain(stayers[0].channelId)
		})

		it('updates the handle of a channel that stays', async () => {
			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })
			const [renamed, ...others] = listRows
			const before = sqlite.query<{ count: number }, []>('SELECT total_changes() AS count').get()

			const result = await syncAislist({
				db,
				fetch: respondWith(
					csvOf([{ channelId: renamed.channelId, handle: '@renamed' }, ...others]),
				),
			})

			expect(sqlite.query('SELECT total_changes() AS count').get()).toEqual({
				count: Number(before?.count) + 1,
			})
			expect(result).toEqual({ total: 1000, inserted: 0, removed: 0, source: 'download' })

			expect(
				db
					.select()
					.from(aislistChannelsTable)
					.all()
					.find((row) => row.channelId === renamed.channelId),
			).toMatchObject({ handle: '@renamed' })
		})

		it('replaces a CSV list with a JSON one, which has no handles', async () => {
			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })

			const channelIds = [...listRows.slice(1), aislistChannelRowFactory.build()].map(
				(row) => row.channelId,
			)

			const result = await syncAislist({ db, fetch: respondWith(JSON.stringify({ channelIds })) })
			const stored = db.select().from(aislistChannelsTable).all()

			expect(result).toEqual({ total: 1000, inserted: 1, removed: 1, source: 'download' })
			expect(new Set(stored.map((row) => row.channelId))).toEqual(new Set(channelIds))
			expect(stored.every((row) => row.handle === null)).toBe(true)
		})

		it('throws and keeps the stored list when the download has fewer than 1000 channels', async () => {
			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })
			const tooShort = respondWith(csvOf(listRows.slice(0, 999)))
			const shortList = syncAislist({ db, fetch: tooShort })

			await expect(shortList).rejects.toThrow('AiSList of 999 channels is too short')
			expect(db.select().from(aislistChannelsTable).all()).toHaveLength(1000)
		})

		it('skips malformed rows and unresolved handles', async () => {
			const noise = ['@unresolved,', 'lonely', '@bad,UCnope', '@a,b,c', ''].join('\n')

			const result = await syncAislist({
				db,
				fetch: respondWith(`${csvOf(listRows)}${noise}\n`),
			})

			expect(result.total).toBe(1000)
		})

		it('fails without touching the table when the download is refused', async () => {
			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })

			const refused = syncAislist({ db, fetch: respondWith('', 503) })

			await expect(refused).rejects.toThrow('AiSList 503')
			expect(db.select().from(aislistChannelsTable).all()).toHaveLength(1000)
		})
	})

	describe('syncAislist with a failing download', () => {
		const bundled = bundledAislist()

		it('seeds an empty table from the bundled list', async () => {
			const result = await syncAislist({ db, fetch: respondWith('', 404) })

			expect(result).toEqual({
				total: bundled.size,
				inserted: bundled.size,
				removed: 0,
				source: 'bundled',
			})
			expect(aislistChannelIds(db)).toEqual(new Set(bundled.keys()))
		})

		it('seeds an empty table when the download is too short', async () => {
			const tooShort = respondWith(csvOf(listRows.slice(0, 10)))
			const result = await syncAislist({ db, fetch: tooShort })

			expect(result).toMatchObject({ total: bundled.size, source: 'bundled' })
		})

		it('throws and leaves a stored list untouched', async () => {
			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })
			const failing = syncAislist({ db, fetch: respondWith('', 404) })

			await expect(failing).rejects.toThrow('AiSList 404')
			expect(db.select().from(aislistChannelsTable).all()).toHaveLength(1000)
		})
	})

	describe('aislistChannelIds', () => {
		it('reads the stored ids and tells list members from other channels', async () => {
			const listed = await aislistChannelRowFactory.transient({ db }).create()

			expect(aislistChannelIds(db)).toEqual(new Set([listed.channelId]))
			expect(isAislistChannel(listed.channelId, db)).toBe(true)
			expect(isAislistChannel('UCnormal0000000000000000', db)).toBe(false)
		})

		it('serves the cached set until a sync or ten minutes pass', async () => {
			const first = await aislistChannelRowFactory.transient({ db }).create()

			expect(aislistChannelIds(db).has(first.channelId)).toBe(true)

			const second = await aislistChannelRowFactory.transient({ db }).create()

			expect(aislistChannelIds(db).has(second.channelId)).toBe(false)

			setSystemTime(new Date(Date.now() + 11 * 60_000))

			try {
				expect(aislistChannelIds(db).has(second.channelId)).toBe(true)
			} finally {
				setSystemTime()
			}
		})

		it('sees the new list right after a sync', async () => {
			expect(aislistChannelIds(db).size).toBe(0)

			await syncAislist({ db, fetch: respondWith(csvOf(listRows)) })

			expect(aislistChannelIds(db).size).toBe(1000)
		})
	})
})

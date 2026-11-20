import { afterEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { eq } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'

import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylistId,
	systemPlaylists,
} from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'

import { importExport, importTakeout } from './file'
import { historyEntry } from './formats/common'
import { importHistory } from './store'

describe('import file', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('Invidious re-import preserves stored history rows and real timestamps', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()
		await importHistory(user.id, [historyEntry('abcdefghijk', 1000)])
		const playlistId = systemPlaylistId(user.id, 'history')

		const bytes = new TextEncoder().encode(
			JSON.stringify({ watch_history: ['abcdefghijk', 'lmnopqrstuv', 'ABCDEFGHIJK'] }),
		)

		const first = await importExport(user.id, bytes)

		const before = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.orderBy(playlistVideosTable.videoId)
			.all()

		expect(first.sections?.history).toEqual({ added: 2, existing: 1, skipped: 0 })
		expect(before.find((row) => row.videoId === 'abcdefghijk')?.addedAt).toEqual(new Date(1000))
		// The second import would advance synthetic times without the insert-only policy.
		vi.useFakeTimers()
		setSystemTime(Date.now() + 1000)
		const second = await importExport(user.id, bytes)

		const after = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.orderBy(playlistVideosTable.videoId)
			.all()

		expect(second.sections?.history).toEqual({ added: 0, existing: 3, skipped: 0 })
		expect(after).toEqual(before)
	})

	it('timestamped history retains the default latest-watch merge', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()
		await importHistory(user.id, [historyEntry('abcdefghijk', 1000)])
		const counts = await importHistory(user.id, [historyEntry('abcdefghijk', 2000)])

		const row = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')))
			.get()

		expect(counts).toEqual({ added: 0, existing: 1, capped: 0 })
		expect(row).toMatchObject({ addedAt: new Date(2000) })
	})

	it('a Takeout import given a signal that is already aborted reads nothing further and saves nothing', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

		const history = JSON.stringify([
			{
				header: 'YouTube',
				titleUrl: 'https://www.youtube.com/watch?v=abcdefghijA',
				time: '2026-10-01T10:00:00Z',
			},
		])

		const archive = new Blob([
			zipSync({ 'Takeout/YouTube and YouTube Music/history/watch-history.json': strToU8(history) }),
		])

		let rejected: Error | null = null

		try {
			await importTakeout(user.id, archive, AbortSignal.abort())
		} catch (error) {
			rejected = error instanceof Error ? error : null
		}

		const saved = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')))
			.all()

		expect(rejected).toHaveProperty('name', 'AbortError')
		expect(saved).toHaveLength(0)
	})
})

import type { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import type { SqliteCell } from '#/features/import/server/formats/common'
import { db } from '#/server/db'
import { systemPlaylistId } from '#/server/db/schema/library'
import { videosTable } from '#/server/db/schema/youtube'

import { ask, confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { exported, fill, seed, stored } from './_fixtures'
import { exportedDatabase, select } from './_newpipe-database'
import { addPlaylists } from './_playlists'

const CHANNEL_URL = `https://www.youtube.com/channel/UC${'e'.repeat(22)}`

/** The videos of a playlist, in order. */
function videosOf(source: Database, name: SqliteCell): SqliteCell[] {
	return source
		.query<{ id: string }, [SqliteCell]>(
			`SELECT substr(s.url, -11) AS id FROM playlists p
			JOIN playlist_stream_join j ON j.playlist_id = p.uid JOIN streams s ON s.uid = j.stream_id
			WHERE p.name = ? ORDER BY j.join_index`,
		)
		.all(name)
		.map(({ id }) => id)
}

function ids(entries: { videoId: string }[]): string[] {
	return entries.map(({ videoId }) => videoId)
}

describe('GET /api/exports/newpipe', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	it('imports as the same library, without what NewPipe has no place for', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)

		const response = await exported(owner, 'newpipe')
		const body = await response.bytes()
		const asked = await ask(body, other)

		expect(await asked.json()).toMatchObject({
			format: 'NewPipe',
			counts: { subscriptions: 1, playlists: 6, history: 4 },
			errors: [],
		})

		const types = 'subscriptions,playlists,history'
		const [result] = await events(await confirm({ body, user: other, types }))

		expect(result).toMatchObject({ type: 'result', result: { existing: 0, skipped: 0 } })

		const before = stored(owner.id)
		const after = stored(other.id)

		expect(after.subscriptions.map(({ id }) => id)).toEqual(
			before.subscriptions.map(({ id }) => id),
		)
		// NewPipe has no date for a position, so it comes back with that of the watch.
		expect(after.history).toEqual(
			before.history.map((entry) => ({
				...entry,
				progressAt: entry.progress === null ? null : entry.addedAt,
			})),
		)
		expect(after.history[0]).toMatchObject({ videoId: 'exportvid01', progress: 45.25 })
		expect(
			Object.fromEntries(after.playlists.map(({ title, videos }) => [title, ids(videos)])),
		).toEqual({
			...Object.fromEntries(
				before.playlists.map(({ title, videos }) => [title.trim(), ids(videos)]),
			),
			'Watch later (imported)': ids(before.watchLater),
			'Liked videos (imported)': ids(before.liked),
		})
	})

	it('imports a position into a known history only where it is the newer one', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		db.insert(videosTable)
			.values(
				['npmerge_001', 'npmerge_002', 'npmerge_003', 'npmerge_004'].map((id) => ({
					id,
					duration: 90,
				})),
			)
			.onConflictDoNothing()
			.run()
		// The export dates each position 500, when the video was watched.
		fill(systemPlaylistId(owner.id, 'history'), [
			{ id: 'npmerge_001', at: 500, progress: 45 },
			{ id: 'npmerge_002', at: 500, progress: 45 },
			{ id: 'npmerge_003', at: 500, progress: 45 },
			{ id: 'npmerge_004', at: 500, progress: 0 },
		])
		fill(systemPlaylistId(other.id, 'history'), [
			{ id: 'npmerge_001', at: 400, progress: 10, progressAt: 600 },
			{ id: 'npmerge_002', at: 600, progress: 10, progressAt: 400 },
			{ id: 'npmerge_003', at: 600 },
		])

		const response = await exported(owner, 'newpipe')
		const body = await response.bytes()
		await events(await confirm({ body, user: other, types: 'history' }))

		const history = stored(other.id).history.toSorted((a, b) => a.videoId.localeCompare(b.videoId))

		expect(history).toEqual([
			{ videoId: 'npmerge_001', addedAt: new Date(500), progress: 10, progressAt: new Date(600) },
			{ videoId: 'npmerge_002', addedAt: new Date(600), progress: 45, progressAt: new Date(500) },
			{ videoId: 'npmerge_003', addedAt: new Date(600), progress: 45, progressAt: new Date(500) },
			{ videoId: 'npmerge_004', addedAt: new Date(500), progress: 0, progressAt: new Date(500) },
		])
	})

	it('writes the columns of a channel and of a video, known or not', async () => {
		const owner = await newUser()
		seed(owner.id)

		const source = await exportedDatabase(owner)

		expect(select(source, 'SELECT * FROM subscriptions')).toEqual([
			{
				uid: 1,
				service_id: 0,
				url: CHANNEL_URL,
				name: 'Export kitchen',
				avatar_url: null,
				subscriber_count: null,
				description: null,
				notification_mode: 0,
			},
		])

		const common = {
			service_id: 0,
			stream_type: 'VIDEO_STREAM',
			view_count: null,
			textual_upload_date: null,
			upload_date: null,
			is_upload_date_approximation: null,
		}

		// The history was written first, by video id.
		expect(select(source, 'SELECT * FROM streams WHERE uid <= 2')).toEqual([
			{
				...common,
				uid: 1,
				url: 'https://www.youtube.com/watch?v=exportvid01',
				title: 'Soup “à la\n” 🍲',
				duration: 90,
				uploader: 'Export kitchen',
				uploader_url: CHANNEL_URL,
				thumbnail_url: 'https://i.ytimg.com/vi/exportvid01/hqdefault.jpg',
			},
			{
				...common,
				uid: 2,
				url: 'https://www.youtube.com/watch?v=exportvid02',
				title: '',
				duration: -1,
				uploader: '',
				uploader_url: null,
				thumbnail_url: 'https://i.ytimg.com/vi/exportvid02/hqdefault.jpg',
			},
		])
	})

	it('writes positions in milliseconds, at the end of a video watched without one', async () => {
		const owner = await newUser()
		seed(owner.id)
		db.insert(videosTable)
			.values([
				{ id: 'npwatched01', duration: 200 },
				{ id: 'nppastend01', duration: 100 },
			])
			.onConflictDoNothing()
			.run()
		fill(systemPlaylistId(owner.id, 'history'), [
			{ id: 'npwatched01', at: 30 },
			{ id: 'nppastend01', at: 20, progress: 101 },
			{ id: 'npatstart01', at: 10, progress: 0 },
		])

		const source = await exportedDatabase(owner)

		expect(
			select(
				source,
				`SELECT substr(url, -11) AS id, access_date, repeat_count, progress_time FROM stream_history h
				JOIN streams ON uid = h.stream_id LEFT JOIN stream_state st ON st.stream_id = uid
				ORDER BY access_date DESC`,
			),
		).toEqual([
			{ id: 'exportvid01', access_date: 70, repeat_count: 1, progress_time: 45_250 },
			{ id: 'exportvid02', access_date: 60, repeat_count: 1, progress_time: null },
			{ id: 'exportvid03', access_date: 50, repeat_count: 1, progress_time: 12_000 },
			{ id: 'exportvid04', access_date: 40, repeat_count: 1, progress_time: null },
			{ id: 'npwatched01', access_date: 30, repeat_count: 1, progress_time: 200_000 },
			{ id: 'nppastend01', access_date: 20, repeat_count: 1, progress_time: 100_000 },
			{ id: 'npatstart01', access_date: 10, repeat_count: 1, progress_time: 0 },
		])
	})

	it('keeps playlists that look alike, an empty one and a video in several of them', async () => {
		const owner = await newUser()
		addPlaylists(owner.id, [
			['Soup 🍲', ['npshared_01', 'nponly_0001']],
			[' Soup 🍲', ['nponly_0002', 'npshared_01']],
			['Nothing yet', []],
		])

		const source = await exportedDatabase(owner)

		const playlists = select(
			source,
			`SELECT name, display_index, is_thumbnail_permanent, substr(url, -11) AS picture
			FROM playlists LEFT JOIN streams s ON s.uid = thumbnail_stream_id ORDER BY display_index`,
		)

		// Without Watch later and Liked, which are empty.
		expect(playlists).toEqual([
			{
				name: 'Soup 🍲',
				display_index: 0,
				is_thumbnail_permanent: 0,
				picture: 'npshared_01',
			},
			{
				name: ' Soup 🍲',
				display_index: 1,
				is_thumbnail_permanent: 0,
				picture: 'nponly_0002',
			},
			{ name: 'Nothing yet', display_index: 2, is_thumbnail_permanent: 0, picture: null },
		])
		expect(playlists.map(({ name }) => videosOf(source, name))).toEqual([
			['npshared_01', 'nponly_0001'],
			['nponly_0002', 'npshared_01'],
			[],
		])
		expect(select(source, 'SELECT count(*) AS n FROM streams')).toEqual([{ n: 3 }])
		expect(
			select(
				source,
				'SELECT thumbnail_stream_id AS picture FROM playlists WHERE display_index = 2',
			),
		).toEqual([{ picture: -1 }])
	})

	it('holds only the chosen kinds of data', async () => {
		const owner = await newUser()
		seed(owner.id)

		const source = await exportedDatabase(owner, 'liked')

		for (const table of ['subscriptions', 'stream_history', 'stream_state']) {
			expect(select(source, `SELECT * FROM ${table}`)).toEqual([])
		}

		expect(select(source, 'SELECT name FROM playlists')).toEqual([{ name: 'Liked videos' }])
		expect(videosOf(source, 'Liked videos')).toEqual(['exportvid01', 'exportvid02'])
	})

	it('keeps a history longer than a page', async () => {
		const owner = await newUser()

		const entries = Array.from({ length: 2500 }, (_, n) => ({
			id: `nplong${`${n}`.padStart(5, '0')}`,
			at: 10_000 - n,
		}))

		fill(systemPlaylistId(owner.id, 'history'), entries)

		const source = await exportedDatabase(owner)

		expect(
			select(
				source,
				`SELECT substr(url, -11) AS id, access_date AS at FROM stream_history
				JOIN streams ON uid = stream_id ORDER BY access_date DESC`,
			),
		).toEqual(entries)
	})
})

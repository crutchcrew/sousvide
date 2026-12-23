import { file } from 'bun'
import { Database } from 'bun:sqlite'
import { describe, expect, it, spyOn } from 'bun:test'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { zipSync } from 'fflate'

import { tempEntries, tempModes, withUmask } from '#tests/helpers/temp'

import { TakeoutFormatError } from '../takeout'
import { parseExport } from './detect'
import { parseNewPipeDatabase, parseNewPipeSubscriptions } from './newpipe'

const id = `UC${'a'.repeat(22)}`

/** A NewPipe database with a YouTube and an other-service row in each table, as its bytes. */
async function newPipeDatabase(): Promise<Uint8Array> {
	const tempPath = path.join(tmpdir(), `newpipe-test-${crypto.randomUUID()}.db`)
	const db = new Database(tempPath)

	try {
		db.run(
			'CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT); CREATE TABLE streams (uid INTEGER, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER)',
		)
		db.run('INSERT INTO subscriptions VALUES (0, ?, ?)', [
			`https://www.youtube.com/channel/${id}`,
			'Channel',
		])
		db.run(
			"INSERT INTO streams VALUES (1, 0, 'https://www.youtube.com/watch?v=abcdefghijk', 'Video'), (2, 1, 'https://other.com/video', 'Other')",
		)
		db.run('INSERT INTO stream_history VALUES (1, 123456), (2, 345678)')
		db.run("INSERT INTO playlists VALUES (1, 'Saved'), (2, 'Empty')")
		db.run('INSERT INTO playlist_stream_join VALUES (1, 1, 0), (1, 2, 1)')
		db.close()

		return await file(tempPath).bytes()
	} finally {
		db.close()
		await file(tempPath).delete()
	}
}

/**
 * The history of a NewPipe database with one video watched at 5000, after `setup` ran on it. The
 * columns are those every NewPipe schema since version 2 has.
 */
async function historyAfter(setup: string) {
	const db = Database.deserialize(await newPipeDatabase())

	try {
		db.run(
			`ALTER TABLE streams ADD COLUMN duration INTEGER;
			CREATE TABLE stream_state (stream_id INTEGER, progress_time INTEGER);
			DELETE FROM stream_history; INSERT INTO stream_history VALUES (1, 5000); ${setup}`,
		)

		const { history } = await parseNewPipeDatabase(db.serialize())

		return history
	} finally {
		db.close()
	}
}

/** What parseNewPipeDatabase makes of a watch without a position. */
const WATCH = {
	videoId: 'abcdefghijk',
	watchedAt: 5000,
	title: 'Video',
	channelId: null,
	channelTitle: null,
}

/** What the parser's copies in the temp directory are named after. */
const COPY_PREFIX = 'sousvide-newpipe-'

/**
 * Parses `bytes` under `mask` as the process umask, noting what each new copy in the temp directory
 * lets others do as the parser closes the database: after it read the copy, while it is still there.
 */
async function parseWatched(
	bytes: Uint8Array,
	mask: number,
): Promise<{ outcome: unknown; seen: Record<string, string>[][] }> {
	const before = tempEntries(COPY_PREFIX)
	const seen: Record<string, string>[][] = []

	/* Once only: the close inside reaches the real method, which the parser's single close needs. */
	const close = spyOn(Database.prototype, 'close').mockImplementationOnce(function watched(
		this: Database,
	) {
		seen.push(tempModes(COPY_PREFIX, before))
		this.close()
	})

	try {
		const outcome = await withUmask(mask, async () =>
			parseNewPipeDatabase(bytes).catch((error) => error),
		)

		return { outcome, seen }
	} finally {
		close.mockRestore()
	}
}

describe('NewPipe import', () => {
	it('subscriptions JSON keeps YouTube channels only', () => {
		expect(
			parseNewPipeSubscriptions({
				app_version: '1',
				subscriptions: [
					{ service_id: 0, url: `https://www.youtube.com/channel/${id}`, name: 'Channel' },
					{ service_id: 1, url: `https://www.youtube.com/channel/${id}` },
					{ service_id: 0, url: `https://example.com/channel/${id}` },
					null,
				],
			}).subscriptions,
		).toEqual({ items: [{ channelId: id, title: 'Channel' }], skipped: 3 })
	})

	it('reads a real SQLite fixture directly and from a settings ZIP', async () => {
		const bytes = await newPipeDatabase()

		for (const input of [
			bytes,
			zipSync({ 'newpipe.db': bytes, 'settings.json': new TextEncoder().encode('{}') }),
		]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- verify each database format independently
			const result = await parseExport(input, 1000)
			expect(result.format).toBe('NewPipe')
			expect(result.subscriptions.items).toHaveLength(1)
			expect(result.history).toMatchObject({
				items: [{ videoId: 'abcdefghijk', watchedAt: 123_456 }],
				skipped: 1,
			})
			expect(result.playlists).toMatchObject({
				items: [
					{ title: 'Saved', videos: [{ videoId: 'abcdefghijk', addedAt: 1000 }] },
					{ title: 'Empty', videos: [] },
				],
				skipped: 1,
			})
		}
	})

	for (const [name, duration, position, expected] of [
		['halfway', 90, 45_250, { duration: 90, progress: 45.25 }],
		['at the start', 90, 0, { duration: 90, progress: 0 }],
		[
			'a second past the end, where NewPipe puts a finished video',
			90,
			91_000,
			{ duration: 90, progress: 90 },
		],
		['in a video of unknown length', -1, 45_000, { duration: null, progress: 45 }],
		['in a video of no length', 0, 45_000, { duration: null, progress: 45 }],
		['in a video of unreadable length', "'long'", 45_000, { duration: null, progress: 45 }],
	] as const) {
		it(`reads a position ${name}, dated by the watch`, async () => {
			expect(
				await historyAfter(
					`UPDATE streams SET duration = ${duration}; INSERT INTO stream_state VALUES (1, ${position})`,
				),
			).toEqual({ items: [{ ...WATCH, ...expected, progressAt: 5000 }], skipped: 0 })
		})
	}

	for (const [name, setup] of [
		['no position', 'UPDATE streams SET duration = 90'],
		['a negative position', 'INSERT INTO stream_state VALUES (1, -1)'],
		['a position that is not a number', "INSERT INTO stream_state VALUES (1, 'halfway')"],
		['an infinite position', 'INSERT INTO stream_state VALUES (1, 9e999)'],
		['no table of positions', 'DROP TABLE stream_state'],
		[
			'a table of positions without the time',
			'ALTER TABLE stream_state DROP COLUMN progress_time; INSERT INTO stream_state VALUES (1)',
		],
		[
			'no durations',
			'ALTER TABLE streams DROP COLUMN duration; INSERT INTO stream_state VALUES (1, 45000)',
		],
	] as const) {
		it(`keeps a watch with ${name}, as one without a position`, async () => {
			expect(await historyAfter(setup)).toEqual({ items: [WATCH], skipped: 0 })
		})
	}

	it('rejects invalid SQLite input with a format error', async () => {
		expect(
			await parseNewPipeDatabase(new TextEncoder().encode('not a database')).catch(
				(error) => error,
			),
		).toHaveProperty('message', expect.stringContaining('NewPipe database'))
	})

	for (const mask of [0o022, 0o077]) {
		describe(`under umask 0${mask.toString(8)}`, () => {
			/* A copy while it exists: a directory only its owner can enter, with an owner-only file in it. */
			const ownerOnly = [{ '.': '700', 'newpipe.db': '600' }]

			it('keeps the copy owner-only while it is read, and removes it afterwards', async () => {
				const before = tempEntries(COPY_PREFIX)
				const { outcome, seen } = await parseWatched(await newPipeDatabase(), mask)

				expect(outcome).toMatchObject({ format: 'NewPipe' })
				expect(seen).toEqual([ownerOnly])
				expect(tempEntries(COPY_PREFIX)).toEqual(before)
			})

			it('removes the copy of a database it rejects', async () => {
				const before = tempEntries(COPY_PREFIX)

				const { outcome, seen } = await parseWatched(
					new TextEncoder().encode('not a database'),
					mask,
				)

				expect(outcome).toBeInstanceOf(TakeoutFormatError)
				expect(seen).toEqual([ownerOnly])
				expect(tempEntries(COPY_PREFIX)).toEqual(before)
			})
		})
	}
})

/*
 * `api:imports` (M3.f): the import status read under load, and the imports themselves (a large
 * Google Takeout archive, a subscriptions CSV, an OPML export, the preview) timed one after another
 * while pages and the status API are read, with those reads' latency during each import.
 */
import { sleep } from 'bun'

import type { Case, Context } from './case'
import { strToU8, takeoutZip } from './imports-fixtures'
import type { LoadResult } from './load'
import { type Numbers, percentile } from './stats'

/** The large archive: 20,000 watches, 400 channels, 8 playlists of 200 videos. */
const TAKEOUT = {
	seed: 42,
	subscriptions: 400,
	playlists: 8,
	videosPerPlaylist: 200,
	history: 20_000,
}

/** Rows the archive's history and playlists hold (`?types=history,playlists`). */
const TAKEOUT_ROWS = TAKEOUT.history + TAKEOUT.playlists * TAKEOUT.videosPerPlaylist

/** Channels in the CSV and OPML imports: seeded ones, so the warm-up after them has little to fetch. */
const CHANNELS = 300

const BOUNDARY = '----benchImportBoundary'

/** Seeded users the imports write to, a fresh one per import and run (the seed has 1,000). */
const FIRST_IMPORT_USER = 900

/** Imports per run: preview, Takeout, CSV, OPML. */
const IMPORTS_PER_RUN = 4

function seededChannel(index: number): string {
	return `UC${String(index).padStart(22, '0')}`
}

function subscriptionsCsv(): Uint8Array {
	const rows = Array.from({ length: CHANNELS }, (_, index) => {
		const id = seededChannel(index * 5)

		return `${id},http://www.youtube.com/channel/${id},Channel ${index}`
	})

	const csv = `Channel ID,Channel URL,Channel title\n${rows.join('\n')}\n`

	return strToU8(
		`--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="subscriptions.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${BOUNDARY}--\r\n`,
	)
}

function opmlExport(): Uint8Array {
	const outlines = Array.from(
		{ length: CHANNELS },
		(_, index) =>
			`<outline text="Channel ${index}" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${seededChannel(index * 5 + 1)}"/>`,
	)

	return strToU8(
		`<?xml version="1.0" encoding="UTF-8"?>\n<opml version="1.1"><body><outline text="YouTube Subscriptions">${outlines.join('\n')}</outline></body></opml>\n`,
	)
}

function now(): number {
	return performance.timeOrigin + performance.now()
}

interface Timed {
	start: number
	end: number
	ok: boolean
}

interface Upload {
	path: string
	cookie: string
	body: Uint8Array
	contentType?: string
}

/**
 * Posts an import and waits for what it saved: the whole JSON answer, or the first NDJSON line (the
 * `result`; the feed warm-up after it goes on on its own).
 */
async function timeImport(ctx: Context, upload: Upload): Promise<Timed> {
	const start = now()

	const response = await fetch(`${ctx.baseURL}${upload.path}`, {
		method: 'POST',
		headers: {
			cookie: upload.cookie,
			origin: ctx.baseURL,
			'content-type': upload.contentType ?? 'application/octet-stream',
		},
		body: upload.body,
		signal: AbortSignal.timeout(600_000),
	})

	let text = ''

	if (response.body !== null) {
		const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()

		for (;;) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- The answer is read chunk by chunk
			const chunk = await reader.read()

			if (chunk.done) {
				break
			}

			text += chunk.value

			if (text.includes('\n')) {
				break
			}
		}

		await reader.cancel()
	}

	return { start, end: now(), ok: response.ok && !text.includes('"error"') }
}

/** Latency of the reads that overlap a window. */
function readsDuring(load: LoadResult, window: [number, number]): number[] {
	const [from, to] = window
	const latencies: number[] = []

	for (const [index, start] of load.starts.entries()) {
		const latency = load.latencies[index] ?? 0

		if (start < to && start + latency > from) {
			latencies.push(latency)
		}
	}

	return latencies.toSorted((first, second) => first - second)
}

const WINDOWS = ['preview', 'takeout', 'csv', 'opml'] as const

/** `GET /api/imports/status` for a user with no import running: the engine's read against Bun's. */
export const importsRead: Case = {
	name: 'api-areas/imports-status',
	description: 'GET /api/imports/status (no import running: one SQLite read), 8 connections',
	connections: 8,
	clientProcesses: 2,
	warmupMs: 2000,
	durationMs: 6000,
	setup: async (ctx) => {
		const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

		return { requests: [{ path: '/api/imports/status', headers }] }
	},
}

/**
 * The imports, one after another, each into a seeded user of its own, while 4 connections read
 * `/feed/history` and the status API: wall time of each, rows per second of the Takeout save, and
 * the reads' p99 while each import runs.
 */
export const importsWrite: Case = {
	name: 'api-areas/imports',
	description: `preview, then import, of a Takeout ZIP (${TAKEOUT.history} watches, ${TAKEOUT.subscriptions} channels, ${TAKEOUT.playlists}×${TAKEOUT.videosPerPlaylist} playlist videos; saved as history and playlists), a ${CHANNELS}-channel CSV and OPML, while 4 connections read /feed/history and /api/imports/status`,
	connections: 4,
	warmupMs: 2000,
	durationMs: 12_000,
	setup: async (ctx) => {
		const cookie = await ctx.cookie()

		return {
			requests: [
				{ path: '/feed/history', headers: { cookie, accept: 'text/html' } },
				{ path: '/api/imports/status', headers: { cookie, accept: 'application/json' } },
			],
		}
	},
	run: (ctx, run) => {
		const archive = takeoutZip(TAKEOUT)
		const csv = subscriptionsCsv()
		const outlines = opmlExport()

		return {
			during: async () => {
				const minted = await ctx.mint(FIRST_IMPORT_USER + run * IMPORTS_PER_RUN, IMPORTS_PER_RUN)

				const uploads: Omit<Upload, 'cookie'>[] = [
					{ path: '/api/imports/preview', body: archive },
					{ path: '/api/imports/auto?types=history,playlists', body: archive },
					{
						path: '/api/imports/subscriptions',
						body: csv,
						contentType: `multipart/form-data; boundary=${BOUNDARY}`,
					},
					{ path: '/api/imports/file', body: outlines },
				]

				const timed: Timed[] = []

				await sleep(1000)

				for (const [index, upload] of uploads.entries()) {
					// oxlint-disable-next-line eslint/no-await-in-loop -- One import at a time, each in a window of its own
					await sleep(500)
					// oxlint-disable-next-line eslint/no-await-in-loop -- As above
					timed.push(await timeImport(ctx, { ...upload, cookie: minted.cookies[index] ?? '' }))
				}

				const windows: Numbers = {}

				for (const [index, name] of WINDOWS.entries()) {
					const one = timed[index]

					if (one !== undefined) {
						windows[`${name}Start`] = one.start
						windows[`${name}End`] = one.end
					}
				}

				return {
					...windows,
					importsFailed: timed.filter((one) => !one.ok).length,
					takeoutMb: archive.byteLength / 1024 / 1024,
				}
			},
			analyze: (load, during) => {
				const extra: Numbers = {
					importsFailed: during.importsFailed ?? Number.NaN,
					takeoutMb: during.takeoutMb ?? Number.NaN,
				}

				for (const name of WINDOWS) {
					const start = during[`${name}Start`] ?? Number.NaN
					const end = during[`${name}End`] ?? Number.NaN
					const reads = readsDuring(load, [start, end])

					extra[`${name}Ms`] = end - start
					extra[`${name}Reads`] = reads.length
					extra[`${name}ReadP50`] = percentile(reads, 50)
					extra[`${name}ReadP99`] = percentile(reads, 99)
					extra[`${name}ReadMax`] = reads.at(-1) ?? Number.NaN
				}

				extra.takeoutRowsPerSec = TAKEOUT_ROWS / ((extra.takeoutMs ?? Number.NaN) / 1000)

				return extra
			},
		}
	},
}

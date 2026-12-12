/*
 * Import inputs generated at run time (nothing big is committed): Google Takeout archives, the CSVs
 * and watch history in them, and the other apps' exports. A seeded generator, so every run and both
 * stacks see the same bytes. Used by the parser differential (bench/imports/differential.ts) and the
 * import bench cases.
 */
import { file } from 'bun'
import { Database } from 'bun:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { strToU8, zipSync, type Zippable } from '../../packages/app/node_modules/fflate'

export { strToU8, zipSync } from '../../packages/app/node_modules/fflate'

export const ROOT = 'Takeout/YouTube and YouTube Music'

/** Mulberry32: a small seeded generator. */
export function random(seed: number): () => number {
	// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 is defined on unsigned 32-bit integers
	let state = seed >>> 0

	return () => {
		// oxlint-disable-next-line eslint/no-bitwise -- As above
		state = (state + 0x6d_2b_79_f5) >>> 0
		let t = state
		// oxlint-disable-next-line eslint/no-bitwise -- As above
		t = Math.imul(t ^ (t >>> 15), t | 1)
		// oxlint-disable-next-line eslint/no-bitwise -- As above
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

		// oxlint-disable-next-line eslint/no-bitwise -- As above
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}

const ID = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function id(next: () => number, length: number): string {
	let out = ''

	for (let index = 0; index < length; index += 1) {
		out += ID[Math.floor(next() * 64)]
	}

	return out
}

/** The last of a video id's 11 characters holds 4 bits: YouTube's ids end in one of these. */
const VIDEO_LAST = 'AEIMQUYcgkosw048'

export function videoId(next: () => number): string {
	return id(next, 10) + VIDEO_LAST.charAt(Math.floor(next() * VIDEO_LAST.length))
}

export function channelId(next: () => number): string {
	return `UC${id(next, 22)}`
}

function csvCell(value: string): string {
	return /[",\n\r]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/** How much a generated Takeout holds, and the seed it is generated from. */
export interface TakeoutSize {
	seed: number
	subscriptions: number
	playlists: number
	videosPerPlaylist: number
	history: number
}

/** `subscriptions.csv` with `count` channels. */
export function subscriptionsCsv(next: () => number, count: number): string {
	const lines = ['Channel ID,Channel URL,Channel title']

	for (let index = 0; index < count; index += 1) {
		const channel = channelId(next)
		lines.push(
			[
				channel,
				`http://www.youtube.com/channel/${channel}`,
				csvCell(`Channel ${index}, "the" one`),
			].join(','),
		)
	}

	return `${lines.join('\n')}\n`
}

/** A `<title>-videos.csv` with `count` videos, added a minute apart. */
export function playlistCsv(
	next: () => number,
	count: number,
	start = Date.UTC(2024, 0, 1),
): string {
	const lines = ['Video ID,Playlist video creation timestamp']

	for (let index = 0; index < count; index += 1) {
		const at = new Date(start + index * 60_000 + Math.floor(next() * 1000)).toISOString()
		lines.push(`${videoId(next)},${at.replace('Z', '+00:00')}`)
	}

	return `${lines.join('\n')}\n`
}

/** `watch-history.json` with `count` entries, newest first, some of them ads or removed videos. */
export function watchHistoryJson(
	next: () => number,
	count: number,
	start = Date.UTC(2025, 5, 1),
): string {
	const entries: unknown[] = []

	for (let index = 0; index < count; index += 1) {
		const video = videoId(next)
		const time = new Date(start - index * 90_000).toISOString()
		const roll = next()

		if (roll < 0.02) {
			entries.push({ header: 'YouTube', title: 'Watched a video that has been removed', time })
		} else if (roll < 0.04) {
			entries.push({
				header: 'YouTube Music',
				title: `Watched ${video}`,
				titleUrl: `https://music.youtube.com/watch?v=${video}`,
				time,
			})
		} else {
			const channel = channelId(next)
			entries.push({
				header: 'YouTube',
				title: `Watched Video ${index} “quoted” é 😀`,
				titleUrl: `https://www.youtube.com/watch?v=${video}`,
				subtitles: [
					{
						name: `Channel ${channel.slice(2, 6)}`,
						url: `https://www.youtube.com/channel/${channel}`,
					},
				],
				time,
				products: ['YouTube'],
				activityControls: ['YouTube watch history'],
			})
		}
	}

	return JSON.stringify(entries, null, 2)
}

/** The first playlists of a generated Takeout; the rest are `List <index>`. */
const TAKEOUT_PLAYLISTS = ['Watch later', 'Liked videos']

/** A whole Google Takeout `.zip`. */
export function takeoutZip(size: TakeoutSize, level: 0 | 6 = 6): Uint8Array {
	const next = random(size.seed)

	const files: Zippable = {
		[`${ROOT}/subscriptions/subscriptions.csv`]: strToU8(
			subscriptionsCsv(next, size.subscriptions),
		),
		[`${ROOT}/playlists/playlists.csv`]: strToU8(
			'Playlist ID,Add new videos to top,Playlist title (original)\n',
		),
		[`${ROOT}/history/watch-history.json`]: strToU8(watchHistoryJson(next, size.history)),
		'Takeout/archive_browser.html': strToU8('<html></html>'),
	}

	for (let index = 0; index < size.playlists; index += 1) {
		const name = TAKEOUT_PLAYLISTS[index] ?? `List ${index}`
		files[`${ROOT}/playlists/${name}-videos.csv`] = strToU8(
			playlistCsv(next, size.videosPerPlaylist),
		)
	}

	return zipSync(files, { level })
}

/** An OPML export of `count` channels. */
export function opml(next: () => number, count: number): string {
	const outlines = Array.from({ length: count }, (_, index) => {
		const channel = channelId(next)

		return `<outline text="Channel ${index} &amp; co" title="Channel ${index} &amp; co" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${channel}"/>`
	})

	return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="1.1"><body><outline text="YouTube Subscriptions" title="YouTube Subscriptions">${outlines.join('\n')}</outline></body></opml>\n`
}

/** A NewPipe database with `count` rows of each kind. */
export async function newPipeDatabase(next: () => number, count: number): Promise<Uint8Array> {
	const path = join(tmpdir(), `sousvide-bench-newpipe-${crypto.randomUUID()}.db`)
	const database = new Database(path)

	try {
		database.run(
			'CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT); CREATE TABLE streams (uid INTEGER, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER)',
		)

		for (let index = 0; index < count; index += 1) {
			database.run('INSERT INTO subscriptions VALUES (?, ?, ?)', [
				index % 7 === 0 ? 1 : 0,
				`https://www.youtube.com/channel/${channelId(next)}`,
				index % 5 === 0 ? '' : `Channel ${index}`,
			])
			database.run('INSERT INTO streams VALUES (?, 0, ?, ?)', [
				index,
				`https://www.youtube.com/watch?v=${videoId(next)}`,
				`Video ${index}`,
			])
			database.run('INSERT INTO stream_history VALUES (?, ?)', [
				index,
				1_700_000_000_000 + index * 1000,
			])
		}

		database.run("INSERT INTO playlists VALUES (1, 'Saved'), (2, ''), (3.0, 'Three')")

		for (let index = 0; index < count; index += 1) {
			database.run('INSERT INTO playlist_stream_join VALUES (?, ?, ?)', [
				(index % 3) + 1,
				index,
				count - index,
			])
		}

		database.close()

		return await file(path).bytes()
	} finally {
		await file(path)
			.delete()
			.catch(() => null)
	}
}

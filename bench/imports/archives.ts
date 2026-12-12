/*
 * The differential's archive inputs (./differential.ts): generated Google Takeouts, archives laid out
 * in other ways, the size limits, NewPipe exports and broken ZIPs.
 */
import {
	newPipeDatabase,
	playlistCsv,
	ROOT,
	strToU8,
	subscriptionsCsv,
	takeoutZip,
	zipSync,
} from '../lib/imports-fixtures'
import { type Case, CHANNEL } from './inputs'

/** A Takeout's folder in Russian. */
const RUSSIAN = 'Takeout/YouTube и YouTube Music'

/** A watch history in Russian: the Takeout's, and the My Activity one beside it. */
const WATCHED = JSON.stringify([
	{
		header: 'YouTube',
		title: 'Вы посмотрели Видео',
		titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
		time: '2024-03-01T12:00:00.000Z',
		subtitles: [{ name: 'Канал', url: `https://www.youtube.com/channel/${CHANNEL}` }],
	},
])

function zip(files: Record<string, string | Uint8Array>, level: 0 | 6 = 6): Uint8Array {
	return zipSync(
		Object.fromEntries(
			Object.entries(files).map(([name, value]) => [
				name,
				value instanceof Uint8Array ? value : strToU8(value),
			]),
		),
		{ level },
	)
}

/** Whole Takeouts from the generator: small, stored without compression, and large. */
function generatedTakeouts(): Case[] {
	return [
		[
			'takeout-small.zip',
			takeoutZip({ seed: 1, subscriptions: 10, playlists: 3, videosPerPlaylist: 5, history: 50 }),
		],
		[
			'takeout-stored.zip',
			takeoutZip({ seed: 2, subscriptions: 5, playlists: 2, videosPerPlaylist: 3, history: 10 }, 0),
		],
		[
			'takeout-large.zip',
			takeoutZip({
				seed: 3,
				subscriptions: 400,
				playlists: 8,
				videosPerPlaylist: 200,
				history: 20_000,
			}),
		],
	]
}

/** Takeouts laid out other ways: no prefix, HTML instead of JSON, in Russian, or no YouTube data. */
function takeoutLayouts(subs: string): Case[] {
	return [
		['takeout-no-prefix.zip', zip({ 'subscriptions/subscriptions.csv': subs }, 0)],
		[
			'takeout-search-html.zip',
			zip({
				[`${ROOT}/subscriptions/subscriptions.csv`]: subs,
				[`${ROOT}/history/search-history.html`]: '<html></html>',
			}),
		],
		[
			'takeout-html-history.zip',
			zip({
				[`${ROOT}/subscriptions/subscriptions.csv`]: subs,
				[`${ROOT}/history/watch-history.html`]: '<html></html>',
			}),
		],
		[
			'takeout-russian.zip',
			zip({
				[`${RUSSIAN}/подписки/подписки.csv`]: `Идентификатор канала,URL канала,Название канала\n${CHANNEL},u,Канал\n`,
				[`${RUSSIAN}/плейлисты/Музыка-видео.csv`]:
					'Идентификатор видео,Временная метка создания видео из плейлиста\ndQw4w9WgXcQ,2023-05-01T10:00:00+00:00\n',
				[`${RUSSIAN}/плейлисты/плейлисты.csv`]:
					'Идентификатор плейлиста,Добавлять новые видео в начало\nPLx,False\n',
				[`${RUSSIAN}/история/история просмотров.json`]: WATCHED,
				[`${RUSSIAN}/история/история поиска.json`]: JSON.stringify([
					{ header: 'YouTube', title: 'Вы искали x', time: '2024-03-01T12:00:00.000Z' },
				]),
				[`${RUSSIAN}/каналы/канал.csv`]: `Идентификатор канала,Название канала,Видимость канала\n${CHANNEL},Мой канал,Открытый\n`,
				'Takeout/Мои действия/YouTube/Мои действия.json': WATCHED,
			}),
		],
		[
			'takeout-activity-only.zip',
			zip({ 'Takeout/Мои действия/YouTube/Мои действия.json': WATCHED }),
		],
		['takeout-drive.zip', zip({ 'Takeout/Drive/a.txt': 'x' })],
		['zip-other.zip', zip({ 'notes/a.txt': 'x' })],
	]
}

/** The same Takeout file twice in one archive, and too many playlists. */
function duplicateTakeouts(subs: string): Case[] {
	return [
		[
			'takeout-dup-subs.zip',
			zip({ 'a/subscriptions/subscriptions.csv': subs, 'b/subscriptions/subscriptions.csv': subs }),
		],
		[
			'takeout-dup-history.zip',
			zip({ 'a/history/watch-history.json': '[]', 'b/history/watch-history.json': '[]' }),
		],
		[
			'takeout-dup-playlist.zip',
			zip({ 'a/playlists/x-videos.csv': 'x', 'b/playlists/x-videos.csv': 'x' }),
		],
		[
			'takeout-201-playlists.zip',
			zip(
				Object.fromEntries(
					Array.from({ length: 201 }, (_, index) => [`playlists/${index}-videos.csv`, 'x']),
				),
			),
		],
	]
}

/** A bad file beside good ones, and the size limits. */
function limitTakeouts(next: () => number, subs: string): Case[] {
	return [
		[
			'takeout-bad-playlist.zip',
			zip({
				[`${ROOT}/playlists/Bad-videos.csv`]: 'Foo,Bar\n1,2\n',
				[`${ROOT}/playlists/Good-videos.csv`]: playlistCsv(next, 2),
				[`${ROOT}/subscriptions/subscriptions.csv`]: subs,
			}),
		],
		['takeout-history-bad.zip', zip({ [`${ROOT}/history/watch-history.json`]: '[1,,2]' })],
		[
			'takeout-subs-too-big.zip',
			zip({ 'subscriptions/subscriptions.csv': new Uint8Array(5 * 1024 * 1024 + 1) }),
		],
		[
			'takeout-history-bomb.zip',
			zip({ 'history/watch-history.json': new Uint8Array(200 * 1024 * 1024 + 1) }),
		],
		[
			'takeout-playlists-batch.zip',
			zip(
				Object.fromEntries(
					Array.from({ length: 11 }, (_, index) => [
						`playlists/${index}-videos.csv`,
						new Uint8Array(5 * 1024 * 1024),
					]),
				),
			),
		],
	]
}

/** The database with its header's write and read versions set (2 is WAL). */
function versions(database: Uint8Array, write: number, read: number): Uint8Array {
	const bytes = new Uint8Array(database)
	bytes[18] = write
	bytes[19] = read

	return bytes
}

function newPipeArchives(database: Uint8Array): Case[] {
	return [
		['newpipe.zip', zip({ 'newpipe.db': database, 'newpipe.settings': 'x' })],
		// Bun's read-only open refuses a WAL read version (it can't make `-shm`/`-wal`).
		['newpipe-wal.db', versions(database, 2, 2)],
		['newpipe-wal.zip', zip({ 'newpipe.db': versions(database, 1, 2) })],
		['newpipe-wal-write.zip', zip({ 'newpipe.db': versions(database, 2, 1) })],
		['newpipe-missing.zip', zip({ 'newpipe.settings': 'x' })],
		['newpipe-bad-db.zip', zip({ 'newpipe.db': 'not sqlite' })],
		['newpipe-nested.zip', zip({ 'dir/newpipe.db': database })],
	]
}

function brokenZips(): Case[] {
	return [
		[
			'zip-truncated.zip',
			takeoutZip({
				seed: 4,
				subscriptions: 3,
				playlists: 1,
				videosPerPlaylist: 2,
				history: 5,
			}).slice(0, 300),
		],
		['zip-header-only.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04])],
	]
}

/** Every archive input, drawing from `next` in this order. */
export async function archives(next: () => number): Promise<Case[]> {
	const subs = subscriptionsCsv(next, 3)
	const database = await newPipeDatabase(next, 30)

	return [
		...generatedTakeouts(),
		...takeoutLayouts(subs),
		...duplicateTakeouts(subs),
		...limitTakeouts(next, subs),
		...newPipeArchives(database),
		...brokenZips(),
	]
}

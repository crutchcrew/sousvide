/*
 * The uploads `api:imports` (./imports.ts) sends, and the steps that send them: generated Takeout
 * files and other apps' exports from one seeded generator, multipart bodies built by hand.
 */
import { Buffer } from 'node:buffer'

import {
	channelId,
	newPipeDatabase,
	playlistCsv,
	random,
	ROOT,
	strToU8,
	subscriptionsCsv,
	takeoutZip,
	watchHistoryJson,
	zipSync,
} from '../../lib/imports-fixtures'
import type { Step } from '../lib/script'
import { ALICE_ID, BOB_ID } from '../lib/users'
import { HIGH, LOW, nested } from './odd-json'

/** The script's generator: the inputs here draw from it first, then the steps. */
export const next = random(31_337)

export const BOUNDARY = '----contractBoundary7MA4YWxkTrZu0gW'

export const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`

/** Seeded channels (`bench/lib/database.ts`), so an import meets rows that are already there. */
export const SEEDED_CHANNEL = 'UC0000000000000000000000'

interface Part {
	/** `files` by default. */
	name?: string
	/** No `filename` at all when null (a string field). */
	filename?: string | null
	content: string | Uint8Array
}

export function multipart(parts: Part[], { end = `--${BOUNDARY}--\r\n` } = {}): Uint8Array {
	const chunks: Uint8Array[] = []

	for (const { name = 'files', filename = 'upload.csv', content } of parts) {
		const disposition =
			filename === null
				? `form-data; name="${name}"`
				: `form-data; name="${name}"; filename="${filename}"`

		chunks.push(
			strToU8(
				`--${BOUNDARY}\r\nContent-Disposition: ${disposition}\r\nContent-Type: text/csv\r\n\r\n`,
			),
			content instanceof Uint8Array ? content : strToU8(content),
			strToU8('\r\n'),
		)
	}

	chunks.push(strToU8(end))

	return Buffer.concat(chunks)
}

/** A raw body with more to the step: who sends it, or headers over the default `Content-Type`. */
interface RawUpload extends Partial<Step> {
	bytes: Uint8Array
}

/** A raw-body POST: the bytes alone, or with more to the step. */
export function post(name: string, path: string, body: Uint8Array | RawUpload): Step {
	const { bytes, headers, ...extra } = body instanceof Uint8Array ? { bytes: body } : body

	return {
		name,
		method: 'POST',
		path,
		bytes,
		...extra,
		headers: { 'content-type': 'application/octet-stream', ...headers },
	}
}

/** Multipart parts with more to the step: who sends them, or headers over the default `Content-Type`. */
interface MultipartUpload extends Partial<Step> {
	parts: Part[]
}

/** A multipart POST to `/api/imports/<kind>`: the parts alone, or with more to the step. */
export function upload(name: string, kind: string, body: Part[] | MultipartUpload): Step {
	const { parts, headers, ...extra } = Array.isArray(body) ? { parts: body } : body

	return post(name, `/api/imports/${kind}`, {
		...extra,
		bytes: multipart(parts),
		headers: { 'content-type': MULTIPART, ...headers },
	})
}

export const subscriptions = `Channel ID,Channel URL,Channel title\n${SEEDED_CHANNEL},u,Seeded\n${subscriptionsCsv(next, 6).split('\n').slice(1).join('\n')}bad,u,Bad\n`

export const translated = `Идентификатор канала,URL канала,Название канала\n${channelId(next)},u,Канал\n`

/** The user playlists the imports fill, made up front: a new one gets a random id on each stack. */
const PLAYLISTS = [
	'Cooking',
	'Music',
	'Watch later (imported)',
	'Liked videos (imported)',
	'List 2',
	'List 3',
	'Import fixture',
	'Saved',
	'Three',
	'Музыка-видео',
]

export const playlistSetup = PLAYLISTS.flatMap((title, index) =>
	[ALICE_ID, BOB_ID].map(
		(user, owner) =>
			`INSERT INTO playlists (id, userId, kind, title, description, privacy, videoCount, createdAt, updatedAt) VALUES ('ctimport${owner}${String(index).padStart(7, '0')}', '${user}', NULL, '${title}', '', 'private', 0, 1700000000000, 1700000000000)`,
	),
)

export const cooking = playlistCsv(next, 4)

export const invidious = JSON.stringify({
	subscriptions: [channelId(next), SEEDED_CHANNEL, 'bad'],
	playlists: [{ title: 'Import fixture', videos: ['abcdefghijk', 'bcdefghijkl', 'x'] }],
	watch_history: ['lmnopqrstuv', 'mnopqrstuvw', 'bad'],
})

export const freeTubeHistory = [
	JSON.stringify({
		videoId: 'abcdefghijk',
		timeWatched: 1_600_000_000_000,
		title: 'T',
		author: 'A',
		authorId: SEEDED_CHANNEL,
	}),
	JSON.stringify({ videoId: 'cdefghijklm', timeWatched: 1_600_000_100_000 }),
	'nope',
].join('\n')

export const takeout = takeoutZip({
	seed: 7,
	subscriptions: 5,
	playlists: 4,
	videosPerPlaylist: 6,
	history: 40,
})

export const takeoutNoSubscriptions = zipSync({
	[`${ROOT}/history/watch-history.json`]: strToU8(watchHistoryJson(next, 5)),
})

export const htmlHistory = zipSync({
	[`${ROOT}/subscriptions/subscriptions.csv`]: strToU8(subscriptions),
	[`${ROOT}/history/watch-history.html`]: strToU8('<html></html>'),
})

export const newPipe = zipSync({
	'newpipe.db': await newPipeDatabase(next, 6),
	'newpipe.settings': strToU8('x'),
})

/** A request from another site: the CSRF check refuses it. */
export const withoutCsrf: Partial<Step> = { headers: { origin: 'https://evil.example' } }

/** A second watch history, from a generator of its own. */
export const otherHistory = watchHistoryJson(random(9), 30)

/**
 * A watch history `JSON.parse` takes and a strict JSON reader refuses (./odd-json.ts): lone
 * surrogates in the titles and the channel name the import stores, a number past `f64` and nesting
 * deeper than 128 levels.
 */
export const oddHistory = `[${[
	`{"header":"YouTube","title":"Watched Odd ${HIGH} video","titleUrl":"https://www.youtube.com/watch?v=oddJsonVid1","subtitles":[{"name":"Odd ${LOW} channel","url":"https://www.youtube.com/channel/UCoddJsonChannel00000001"}],"time":"2025-04-01T10:00:00.000Z","n":1e400,"deep":${nested(400)}}`,
	`{"header":"YouTube","title":"Watched ${LOW}${HIGH}","titleUrl":"https://www.youtube.com/watch?v=oddJsonVid2","time":"2025-04-01T09:00:00.000Z","products":[-1e400]}`,
].join(',')}]`

/* The rows `api:invidious-auth` adds to the seeded database, and what it normalises. */
import { CryptoHasher } from 'bun'

import { ALICE_ID, BOB_ID } from '../../lib/users'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	BOB_UNLISTED,
	BROKEN,
	DAY,
	DOOMED,
	FRESH,
	LONG,
	MINE,
	SCOPED,
	STUB_VIDEO,
	channel,
	ranks,
	seeded,
	upload,
} from './shared'

function tokenRow(id: string, value: string, scopes: string[]): string {
	const hash = new CryptoHasher('sha256').update(value).digest('hex')

	return `INSERT INTO api_tokens (id, userId, hash, scopes, label, createdAt, lastUsedAt) VALUES ('${id}', '${ALICE_ID}', '${hash}', '${JSON.stringify(scopes)}', '${id}', ${FRESH}, ${FRESH})`
}

interface PlaylistRow {
	id: string
	user: string
	title: string
	privacy: string
	at: number
}

function playlistRow({ id, user, title, privacy, at }: PlaylistRow): string {
	return `INSERT INTO playlists (id, userId, kind, title, description, privacy, createdAt, updatedAt) VALUES ('${id}', '${user}', NULL, '${title}', '<b>"${title}"</b> & ''more''', '${privacy}', ${at}, 1700000000000)`
}

/** The seeded videos `numbers` as the playlist's entries, ranked `a0` on. */
function entries(playlistId: string, numbers: number[]): string {
	const keys = ranks(numbers.length)

	const values = numbers.map(
		(n, index) => `('${playlistId}', '${seeded(n)}', '${keys[index]}', ${1000 + index})`,
	)

	return `INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ${values.join(', ')}`
}

export const setup = [
	// Fresh details: Bun skips YouTube for a video it fetched under six hours ago
	`UPDATE video_details SET fetchedAt = ${FRESH}`,
	// The feed's window is the last 30 days: upload `v` of every channel was `v` days and 150 minutes ago
	`UPDATE videos SET publishedAt = ${FRESH} - (CAST(substr(id, 5) AS INTEGER) % 20) * ${DAY} - 9000000 WHERE id LIKE 'perf%'`,
	`UPDATE videos SET membersOnly = 1 WHERE id = '${upload(120)}'`,
	`UPDATE videos SET scheduledAt = ${FRESH + DAY}, startedAt = NULL WHERE id = '${upload(140)}'`,
	`UPDATE videos SET unavailable = 1 WHERE id = '${upload(160)}'`,
	`UPDATE videos SET type = 'livestream' WHERE id = '${upload(180)}'`,
	`UPDATE videos SET title = '"Quoted" & <tagged> ünïcode 😀', views = NULL, duration = NULL WHERE id = '${upload(200)}'`,
	`UPDATE videos SET publishedAt = ${FRESH - 40 * DAY} WHERE id = '${upload(220)}'`,
	// A livestream on air, in a playlist: its entry is `liveNow`
	`UPDATE videos SET type = 'livestream', startedAt = ${FRESH - 3_600_000} WHERE id = '${seeded(302)}'`,
	`INSERT OR IGNORE INTO hidden_videos (userId, videoId, createdAt) VALUES ('${ALICE_ID}', '${upload(240)}', 1)`,
	`INSERT OR IGNORE INTO hidden_channels (userId, channelId, createdAt) VALUES ('${ALICE_ID}', '${channel(13)}', 1)`,
	`INSERT INTO videos (id, channelId, title, type) VALUES ('${STUB_VIDEO}', '${channel(0)}', NULL, 'video')`,
	`INSERT OR IGNORE INTO feed_recommendation_pools (userId, signature, builtAt) VALUES ('${ALICE_ID}', 'seeded', 123)`,
	tokenRow('iv-scoped', SCOPED, ['GET:playlists*', 'post;DELETE:history*', ':feed']),
	tokenRow('iv-broken', BROKEN, ['GET']),
	playlistRow({ id: MINE, user: ALICE_ID, title: 'IV mine', privacy: 'private', at: 20 }),
	playlistRow({ id: LONG, user: ALICE_ID, title: 'IV long', privacy: 'unlisted', at: 21 }),
	playlistRow({ id: DOOMED, user: ALICE_ID, title: 'IV doomed', privacy: 'public', at: 22 }),
	playlistRow({ id: BOB_PUBLIC, user: BOB_ID, title: 'IV bob public', privacy: 'public', at: 23 }),
	playlistRow({
		id: BOB_PRIVATE,
		user: BOB_ID,
		title: 'IV bob private',
		privacy: 'private',
		at: 24,
	}),
	playlistRow({
		id: BOB_UNLISTED,
		user: BOB_ID,
		title: 'IV bob unlisted',
		privacy: 'unlisted',
		at: 25,
	}),
	entries(MINE, [300, 301, 302, 303, 304]),
	entries(
		LONG,
		Array.from({ length: 130 }, (_, index) => 310 + index),
	),
	entries(DOOMED, [300]),
	entries(BOB_PUBLIC, [300, 450]),
	entries(BOB_PRIVATE, [451]),
	entries(BOB_UNLISTED, [452]),
	`INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('LL${ALICE_ID}', '${seeded(330)}', 'a5', 5)`,
]

/**
 * `"updated"` is a playlist's `updatedAt` in seconds: a write in the run lands in either stack's
 * second. It stays a number (`-1`): the contracts check the normalised body.
 */
export function normalise(text: string): string {
	const from = Math.floor(FRESH / 1000)

	return text.replaceAll(/"updated":(?<seconds>\d{10})(?!\d)/gu, (whole, seconds: string) =>
		Number(seconds) >= from ? '"updated":-1' : whole,
	)
}

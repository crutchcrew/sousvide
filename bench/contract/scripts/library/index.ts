/*
 * `api:library`: `/api/playlists/**` and `PATCH /api/watch/<id>`. Reads (lists, pages, cursors,
 * search), every write and its triggers (compared table by table after the run), the requests
 * the engine hands to Bun (a YouTube playlist, a copy, a video Bun fetches first), the
 * preferences the writes obey, validation in the order the TS checks it, ownership, auth, CSRF
 * and the `progress` limit.
 */
import type { Script } from '../../lib/script'
import { ALICE_ID, BOB_ID } from '../../lib/users'
import { bodies } from './bodies'
import { created, updated } from './edits'
import { moved } from './moves'
import { oddJson } from './odd-json'
import { limited, preferencesOff } from './preferences'
import { reads } from './reads'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	BOB_UNLISTED,
	DOOMED,
	LIVE_VIDEO,
	LONG,
	MINE,
	MINE_PUBLIC,
	ranks,
	seeded,
	STUB_VIDEO,
	WILD_VIDEO,
} from './shared'
import { added, removed } from './videos'
import { watched } from './watch'

interface PlaylistRow {
	id: string
	user: string
	title: string
	privacy: string
	/** `createdAt` and `updatedAt`: the order `GET /api/playlists` lists them in. */
	at: number
}

function playlistRow({ id, user, title, privacy, at }: PlaylistRow): string {
	return `INSERT INTO playlists (id, userId, kind, title, description, privacy, createdAt, updatedAt) VALUES ('${id}', '${user}', NULL, '${title}', 'About ${title}', '${privacy}', ${at}, ${at})`
}

/** The `videos` (by `seeded` number) as entries of the playlist, ranked from key `from` on. */
function entries(playlistId: string, videos: number[], from = 0): string {
	const keys = ranks(from + videos.length).slice(from)

	const values = videos.map(
		(video, index) => `('${playlistId}', '${seeded(video)}', '${keys[index]}', ${1000 + index})`,
	)

	return `INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ${values.join(', ')}`
}

/** Made here once: both stacks start from the same copy. */
const FRESH = Date.now()

export const script: Script = {
	area: 'api:library',
	setup: [
		// Fresh details: Bun skips YouTube for a video it fetched under six hours ago
		`UPDATE video_details SET fetchedAt = ${FRESH}`,
		`INSERT INTO videos (id, channelId, title, type) VALUES ('${STUB_VIDEO}', 'UC0000000000000000000000', NULL, 'video')`,
		`UPDATE videos SET type = 'livestream', duration = NULL WHERE id = '${LIVE_VIDEO}'`,
		`UPDATE videos SET title = '100% _wild_ title' WHERE id = '${WILD_VIDEO}'`,
		`UPDATE users SET displayName = 'Bob B.' WHERE id = '${BOB_ID}'`,
		`INSERT INTO feed_recommendation_pools (userId, signature, builtAt) VALUES ('${ALICE_ID}', 'seeded', 123), ('${BOB_ID}', 'seeded', 456)`,
		playlistRow({ id: MINE, user: ALICE_ID, title: 'Mine', privacy: 'private', at: 10 }),
		playlistRow({
			id: MINE_PUBLIC,
			user: ALICE_ID,
			title: 'Mine in public',
			privacy: 'public',
			at: 11,
		}),
		playlistRow({ id: DOOMED, user: ALICE_ID, title: 'Doomed', privacy: 'private', at: 12 }),
		playlistRow({ id: LONG, user: ALICE_ID, title: 'Long', privacy: 'private', at: 13 }),
		playlistRow({
			id: BOB_PUBLIC,
			user: BOB_ID,
			title: 'Bob in public',
			privacy: 'public',
			at: 14,
		}),
		playlistRow({
			id: BOB_PRIVATE,
			user: BOB_ID,
			title: 'Bob in private',
			privacy: 'private',
			at: 15,
		}),
		playlistRow({
			id: BOB_UNLISTED,
			user: BOB_ID,
			title: 'Bob unlisted',
			privacy: 'unlisted',
			at: 16,
		}),
		entries(MINE, [1, 22, 23]),
		entries(DOOMED, [1]),
		entries(
			LONG,
			Array.from({ length: 130 }, (_, index) => 100 + index * 3),
		),
		// A watched copy of a video in the long playlist: its entries carry the position
		entries(`HL${ALICE_ID}`, [100], 200),
		entries(BOB_PUBLIC, [30, 31, 1]),
		entries(BOB_PRIVATE, [30]),
		entries(BOB_UNLISTED, [32]),
		// A like: the `liked_videos_insert` trigger writes the rating
		`INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('LL${ALICE_ID}', '${seeded(24)}', 'a0', 5)`,
	],
	// The ids `POST /api/playlists` makes up: 16 of `[a-z0-9]`, never a seeded user's
	volatile: [/(?<![\w-])(?!perf\d{12}(?![\w-]))[a-z0-9]{16}(?![\w-])/gu],
	steps: [
		...reads,
		...created,
		...updated,
		...bodies,
		...oddJson,
		...added,
		...moved,
		...watched,
		...preferencesOff,
		...removed,
		...limited,
	],
}

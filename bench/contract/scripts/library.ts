import type { Json, Script, Step } from '../lib/script'
/*
 * `api:library`: `/api/playlists/**` and `PATCH /api/watch/<id>`. Reads (lists, pages, cursors,
 * search), every write and its triggers (compared table by table after the run), the requests
 * the engine hands to Bun (a YouTube playlist, a copy, a video Bun fetches first), the
 * preferences the writes obey, validation in the order the TS checks it, ownership, auth, CSRF
 * and the `progress` limit.
 */
import { ALICE_ID, BOB_ID } from '../lib/users'

/** Seeded video `n * 10`: its id ends in `0`, so it passes `isVideoId`. Alice watched 0–9, bob 10–19. */
function seeded(n: number): string {
	return `perf${String(n).padStart(6, '0')}0`
}

/** Not in the database: Bun fetches it (and fails, the upstream is unreachable). */
const UNKNOWN_VIDEO = 'dQw4w9WgXcQ'

/** A stub: a row the refresh job never filled (`updatedAt` null). */
const STUB_VIDEO = 'stubvideo0A'

/** A livestream: positions are never saved for it. */
const LIVE_VIDEO = seeded(25)

/** Titled with LIKE's wildcards. */
const WILD_VIDEO = seeded(26)

/** Alice's playlists made by the setup; bob's likewise. */
const MINE = 'PL-alice-mine'

const MINE_PUBLIC = 'PL-alice-public'

const DOOMED = 'PL-alice-doomed'

const LONG = 'PL-alice-long'

const BOB_PUBLIC = 'PL-bob-public'

const BOB_PRIVATE = 'PL-bob-private'

const BOB_UNLISTED = 'PL-bob-unlisted'

/** No such library playlist: a YouTube id, which Bun looks up. */
const YOUTUBE_PLAYLIST = 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'

/** `'a0'`…`'az'` then `'b00'`…: valid fractional-indexing keys in ascending order. */
function ranks(count: number): string[] {
	const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
	const keys = [...digits].map((digit) => `a${digit}`)

	for (const first of digits) {
		for (const second of digits) {
			keys.push(`b${first}${second}`)
		}
	}

	return keys.slice(0, count)
}

/** `encodeCursor('playlist-entries:<id>', { rank })`. */
function cursor(playlistId: string, rank: string, kind = 'playlist-entries'): string {
	const json = JSON.stringify({ k: `${kind}:${playlistId}`, p: { rank } })

	return `sv1.${Buffer.from(json).toString('base64url')}`
}

function playlistRow(id: string, user: string, title: string, privacy: string, n: number): string {
	return `INSERT INTO playlists (id, userId, kind, title, description, privacy, createdAt, updatedAt) VALUES ('${id}', '${user}', NULL, '${title}', 'About ${title}', '${privacy}', ${n}, ${n})`
}

function entries(playlistId: string, videos: number[], from = 0): string {
	const keys = ranks(from + videos.length).slice(from)
	const values = videos.map(
		(video, index) => `('${playlistId}', '${seeded(video)}', '${keys[index]}', ${1000 + index})`,
	)

	return `INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ${values.join(', ')}`
}

/** Values made here once: both stacks start from the same copy. */
const FRESH = Date.now()

function preferences(name: string, changes: Record<string, Json>): Step {
	return { name, method: 'PATCH', path: '/api/account/preferences', json: changes }
}

const lists: Step[] = [
	{ name: 'GET /api/playlists', path: '/api/playlists' },
	{ name: 'GET /api/playlists?items=3', path: '/api/playlists?items=3' },
	{
		name: 'GET /api/playlists?items=2&contains',
		path: `/api/playlists?items=2&contains=${seeded(1)}`,
	},
	{ name: 'GET /api/playlists/WL', path: '/api/playlists/WL' },
	{ name: 'GET /api/playlists/LL', path: '/api/playlists/LL' },
	{ name: 'GET /api/playlists/HL', path: '/api/playlists/HL' },
]

/** The auth and CSRF failures every write shares. */
function guarded(name: string, method: string, path: string, json?: Json): Step[] {
	return [
		{ name: `${name} anonymous`, method, path, json, as: 'anonymous' },
		{ name: `${name} revoked`, method, path, json, as: 'revoked' },
		{
			name: `${name} garbage bearer`,
			method,
			path,
			json,
			as: 'garbage',
			headers: { origin: null },
		},
		{ name: `${name} without Origin`, method, path, json, headers: { origin: null } },
		{
			name: `${name} from another site`,
			method,
			path,
			json,
			headers: { origin: 'https://evil.example' },
		},
		{ name: `${name} Invidious token`, method, path, json, as: 'invidious' },
	]
}

const reads: Step[] = [
	...lists,
	{ name: 'GET /api/playlists?items=20', path: '/api/playlists?items=20' },
	{ name: 'GET /api/playlists?items=0', path: '/api/playlists?items=0' },
	{ name: 'GET /api/playlists?items=21', path: '/api/playlists?items=21' },
	{ name: 'GET /api/playlists?items=1.5', path: '/api/playlists?items=1.5' },
	{ name: 'GET /api/playlists?items=', path: '/api/playlists?items=' },
	{ name: 'GET /api/playlists?contains=bad', path: '/api/playlists?contains=bad' },
	{
		name: 'GET /api/playlists?contains=bad&items=99 (items first)',
		path: '/api/playlists?contains=bad&items=99',
	},
	{ name: 'GET /api/playlists?contains=unknown', path: `/api/playlists?contains=${UNKNOWN_VIDEO}` },
	{ name: 'GET /api/playlists as bob', path: '/api/playlists?items=5', as: 'bob' },
	{ name: 'GET /api/playlists as admin', path: '/api/playlists', as: 'admin' },
	{ name: 'GET /api/playlists bearer', path: '/api/playlists', bearer: true },
	{ name: 'GET /api/playlists anonymous', path: '/api/playlists', as: 'anonymous' },
	{ name: 'GET /api/playlists revoked', path: '/api/playlists', as: 'revoked' },
	{ name: 'GET /api/playlists garbage bearer', path: '/api/playlists', as: 'garbage' },
	{ name: 'GET /api/playlists Invidious token', path: '/api/playlists', as: 'invidious' },
	{
		name: 'GET /api/playlists no gzip',
		path: '/api/playlists',
		headers: { 'accept-encoding': null },
	},
	{ name: 'HEAD /api/playlists', method: 'HEAD', path: '/api/playlists' },
	{ name: 'GET /api/playlists/ (trailing slash)', path: '/api/playlists/' },

	{ name: 'GET a long playlist', path: `/api/playlists/${LONG}` },
	{
		name: 'GET a long playlist, page 2',
		path: `/api/playlists/${LONG}?cursor=${cursor(LONG, ranks(130)[99] ?? '')}`,
	},
	{
		name: 'GET a long playlist, a cursor past the end',
		path: `/api/playlists/${LONG}?cursor=${cursor(LONG, 'zz')}`,
	},
	{
		name: 'GET history, page 2',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, 'aZ')}`,
	},
	{
		name: 'GET history, a cursor of another playlist',
		path: `/api/playlists/HL?cursor=${cursor(`WL${ALICE_ID}`, 'a0')}`,
	},
	{
		name: 'GET history, a cursor of another kind',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, 'a0', 'feed')}`,
	},
	{
		name: 'GET history, an empty-rank cursor',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, '')}`,
	},
	{ name: 'GET history, a garbage cursor', path: '/api/playlists/HL?cursor=garbage' },
	{ name: 'GET history, an empty cursor', path: '/api/playlists/HL?cursor=' },
	{ name: 'GET history?q=video 4', path: '/api/playlists/HL?q=video%204' },
	{
		name: 'GET history?q= PERFORMANCE  video',
		path: '/api/playlists/HL?q=%20PERFORMANCE%20%20video',
	},
	{ name: 'GET history?q=nothing', path: '/api/playlists/HL?q=nothing-matches' },
	{ name: 'GET history?q=%', path: '/api/playlists/HL?q=%25' },
	{ name: 'GET history?q=201 characters', path: `/api/playlists/HL?q=${'x'.repeat(201)}` },
	{
		name: 'GET history?q=200 characters, padded',
		path: `/api/playlists/HL?q=%20${'é'.repeat(200)}%20`,
	},
	{
		name: 'GET history?q=, cursor and query',
		path: `/api/playlists/HL?q=video&cursor=${cursor(`HL${ALICE_ID}`, 'a9')}`,
	},
	{ name: 'GET my private playlist', path: `/api/playlists/${MINE}` },
	{ name: 'GET bob’s public playlist', path: `/api/playlists/${BOB_PUBLIC}` },
	{ name: 'GET bob’s unlisted playlist', path: `/api/playlists/${BOB_UNLISTED}` },
	{ name: 'GET bob’s private playlist', path: `/api/playlists/${BOB_PRIVATE}` },
	{ name: 'GET bob’s history by its id', path: `/api/playlists/HL${BOB_ID}` },
	{ name: 'GET my history by its id', path: `/api/playlists/HL${ALICE_ID}` },
	{ name: 'GET bob’s public playlist as bob', path: `/api/playlists/${BOB_PUBLIC}`, as: 'bob' },
	{ name: 'GET a YouTube playlist (Bun)', path: `/api/playlists/${YOUTUBE_PLAYLIST}` },
	{ name: 'GET /api/playlists/x', path: '/api/playlists/x' },
	{ name: 'GET /api/playlists/bad!id', path: '/api/playlists/bad!id' },
	{ name: 'GET /api/playlists/WL anonymous', path: '/api/playlists/WL', as: 'anonymous' },
	{
		name: 'GET bob’s public playlist anonymous',
		path: `/api/playlists/${BOB_PUBLIC}`,
		as: 'anonymous',
	},
	{ name: 'GET /api/playlists/WL revoked', path: '/api/playlists/WL', as: 'revoked' },
	{ name: 'GET /api/playlists/WL bearer', path: '/api/playlists/WL', bearer: true },
	{ name: 'GET /api/playlists/WL Invidious token', path: '/api/playlists/WL', as: 'invidious' },
]

const created: Step[] = [
	{
		name: 'POST a playlist',
		method: 'POST',
		path: '/api/playlists',
		json: { title: '  Road trip ' },
	},
	{
		name: 'POST the same title',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'Road trip' },
	},
	{
		name: 'POST a public playlist with a description',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'Shared', description: 'For everyone', privacy: 'public' },
	},
	{
		name: 'POST an unlisted playlist',
		method: 'POST',
		path: '/api/playlists',
		json: { title: '😀'.repeat(75), privacy: 'unlisted', extra: 1 },
	},
	{ name: 'POST a blank title', method: 'POST', path: '/api/playlists', json: { title: ' \n ' } },
	{ name: 'POST no title', method: 'POST', path: '/api/playlists', json: { description: 'x' } },
	{
		name: 'POST a long title',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'x'.repeat(151) },
	},
	{
		name: 'POST a long astral title',
		method: 'POST',
		path: '/api/playlists',
		json: { title: '😀'.repeat(76) },
	},
	{
		name: 'POST a long description and a long title',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'x'.repeat(151), description: 'y'.repeat(501) },
	},
	{ name: 'POST a numeric title', method: 'POST', path: '/api/playlists', json: { title: 5 } },
	{
		name: 'POST a bad privacy',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'P', privacy: 'secret' },
	},
	{
		name: 'POST a bad privacy and a numeric title',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 5, privacy: 'secret', description: 7 },
	},
	{
		name: 'POST a null description',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'N', description: null },
	},
	{ name: 'POST an array', method: 'POST', path: '/api/playlists', json: [] },
	{ name: 'POST a string', method: 'POST', path: '/api/playlists', json: 'title' },
	{ name: 'POST null', method: 'POST', path: '/api/playlists', json: null },
	{
		name: 'POST bad JSON',
		method: 'POST',
		path: '/api/playlists',
		text: '{"title":',
		headers: { 'content-type': 'application/json' },
	},
	{ name: 'POST no body', method: 'POST', path: '/api/playlists' },
	{ name: 'POST a BOM', method: 'POST', path: '/api/playlists', text: '﻿{"title":"BOM"}' },
	{
		name: 'POST duplicate keys',
		method: 'POST',
		path: '/api/playlists',
		text: '{"title":5,"title":"Dupe"}',
	},
	{
		name: 'POST a body over 4 KiB',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'Big', description: 'x'.repeat(5000) },
	},
	{
		name: 'POST a copy of a YouTube playlist (Bun)',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'Copy', source: YOUTUBE_PLAYLIST },
	},
	{
		name: 'POST a bad source',
		method: 'POST',
		path: '/api/playlists',
		json: { title: 'Copy', source: 5 },
	},
	{
		name: 'POST a playlist as bob',
		method: 'POST',
		path: '/api/playlists',
		as: 'bob',
		json: { title: 'Road trip' },
	},
	{
		name: 'POST a playlist bearer, no Origin',
		method: 'POST',
		path: '/api/playlists',
		bearer: true,
		headers: { origin: null },
		json: { title: 'By bearer' },
	},
	...guarded('POST /api/playlists', 'POST', '/api/playlists', { title: 'Guarded' }),
	{ name: 'GET /api/playlists after creating', path: '/api/playlists?items=1' },
]

const updated: Step[] = [
	{
		name: 'PATCH a title',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { title: ' Renamed ' },
	},
	{ name: 'PATCH nothing', method: 'PATCH', path: `/api/playlists/${MINE}`, json: {} },
	{
		name: 'PATCH to its own title',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { title: 'Renamed' },
	},
	{
		name: 'PATCH to a taken title',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { title: 'Road trip' },
	},
	{
		name: 'PATCH privacy and description',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { privacy: 'unlisted', description: '' },
	},
	{
		name: 'PATCH a long description',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { description: 'x'.repeat(501) },
	},
	{
		name: 'PATCH a blank title and a long description',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { title: '', description: 'x'.repeat(501) },
	},
	{
		name: 'PATCH a source',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { source: 'x' },
	},
	{
		name: 'PATCH a bad privacy',
		method: 'PATCH',
		path: `/api/playlists/${MINE}`,
		json: { privacy: 1 },
	},
	{ name: 'PATCH bad JSON', method: 'PATCH', path: `/api/playlists/${MINE}`, text: 'nope' },
	{
		name: 'PATCH Watch later',
		method: 'PATCH',
		path: '/api/playlists/WL',
		json: { title: 'Mine now' },
	},
	{ name: 'PATCH Watch later, bad JSON', method: 'PATCH', path: '/api/playlists/WL', text: 'nope' },
	{
		name: 'PATCH bob’s public playlist',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}`,
		json: { title: 'Mine' },
	},
	{
		name: 'PATCH bob’s public playlist, bad JSON (ownership first)',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}`,
		text: 'nope',
	},
	{
		name: 'PATCH bob’s private playlist',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PRIVATE}`,
		json: {},
	},
	{
		name: 'PATCH no such playlist',
		method: 'PATCH',
		path: '/api/playlists/PL-nothing-here',
		json: {},
	},
	{
		name: 'PATCH a YouTube playlist',
		method: 'PATCH',
		path: `/api/playlists/${YOUTUBE_PLAYLIST}`,
		json: {},
	},
	{ name: 'PATCH /api/playlists/x', method: 'PATCH', path: '/api/playlists/x', json: {} },
	{
		name: 'PATCH bob’s public playlist as bob',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}`,
		as: 'bob',
		json: { description: 'Edited by bob' },
	},
	...guarded('PATCH a playlist', 'PATCH', `/api/playlists/${MINE}`, { title: 'Guarded' }),
	{ name: 'DELETE a playlist', method: 'DELETE', path: `/api/playlists/${DOOMED}` },
	{ name: 'DELETE it again', method: 'DELETE', path: `/api/playlists/${DOOMED}` },
	{ name: 'DELETE Liked', method: 'DELETE', path: '/api/playlists/LL' },
	{ name: 'DELETE bob’s public playlist', method: 'DELETE', path: `/api/playlists/${BOB_PUBLIC}` },
	{
		name: 'DELETE bob’s private playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PRIVATE}`,
	},
	...guarded('DELETE a playlist', 'DELETE', `/api/playlists/${MINE_PUBLIC}`),
	{ name: 'GET /api/playlists after editing', path: '/api/playlists' },
	{ name: 'GET bob’s public playlist after bob’s edit', path: `/api/playlists/${BOB_PUBLIC}` },
]

const WL_VIDEO = seeded(2)

const LL_VIDEO = seeded(3)

const added: Step[] = [
	{ name: 'PUT into Watch later', method: 'PUT', path: `/api/playlists/WL/videos/${WL_VIDEO}` },
	{
		name: 'PUT into Watch later again',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT another into Watch later',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(4)}`,
	},
	{
		name: 'PUT a third into Watch later',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${WILD_VIDEO}`,
	},
	{ name: 'PUT into Liked', method: 'PUT', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{ name: 'PUT into Liked again', method: 'PUT', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{
		name: 'PUT into history (a first watch)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(50)}`,
	},
	{
		name: 'PUT into history (a repeat)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(50)}`,
	},
	{
		name: 'PUT into history (a repeat of a seeded watch)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
	},
	{
		name: 'PUT a seeded watch into history',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(20)}`,
	},
	{
		name: 'PUT into my playlist',
		method: 'PUT',
		path: `/api/playlists/${MINE}/videos/${seeded(6)}`,
	},
	{
		name: 'PUT a livestream into my playlist',
		method: 'PUT',
		path: `/api/playlists/${MINE}/videos/${LIVE_VIDEO}`,
	},
	{
		name: 'PUT an unknown video (Bun)',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${UNKNOWN_VIDEO}`,
	},
	{ name: 'PUT a stub (Bun)', method: 'PUT', path: `/api/playlists/WL/videos/${STUB_VIDEO}` },
	{
		name: 'PUT a stub into history (Bun)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${STUB_VIDEO}`,
	},
	{ name: 'PUT a bad video id', method: 'PUT', path: '/api/playlists/WL/videos/perf0000001' },
	{ name: 'PUT a bad playlist id', method: 'PUT', path: `/api/playlists/x/videos/${WL_VIDEO}` },
	{
		name: 'PUT into bob’s public playlist',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT into bob’s private playlist',
		method: 'PUT',
		path: `/api/playlists/${BOB_PRIVATE}/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT an unknown video into bob’s playlist (ownership first)',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${UNKNOWN_VIDEO}`,
	},
	{
		name: 'PUT into no such playlist',
		method: 'PUT',
		path: `/api/playlists/PL-nothing-here/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT into bob’s playlist as bob',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${WL_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PUT into Liked as bob',
		method: 'PUT',
		path: `/api/playlists/LL/videos/${LL_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PUT with a body',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(7)}`,
		json: { ignored: true },
	},
	...guarded('PUT into Watch later', 'PUT', `/api/playlists/WL/videos/${seeded(8)}`),
	{
		name: 'GET /api/playlists?contains after adding',
		path: `/api/playlists?items=4&contains=${WL_VIDEO}`,
	},
	{ name: 'GET Watch later?q=_', path: '/api/playlists/WL?q=_' },
	{ name: 'GET Watch later?q=100%', path: '/api/playlists/WL?q=100%25' },
]

const moved: Step[] = [
	{
		name: 'PATCH to the top',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: null },
	},
	{
		name: 'PATCH below another',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: seeded(4) },
	},
	{
		name: 'PATCH to the bottom',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${seeded(4)}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH below the one already above',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WILD_VIDEO}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH after itself',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH after a video not in it',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: seeded(9) },
	},
	{
		name: 'PATCH a video not in it',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${seeded(9)}`,
		json: { after: null },
	},
	{
		name: 'PATCH without after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: {},
	},
	{
		name: 'PATCH a numeric after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: 5 },
	},
	{
		name: 'PATCH a bad after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: 'bad' },
	},
	{
		name: 'PATCH an array',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: [],
	},
	{
		name: 'PATCH bad JSON',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		text: '{',
	},
	{
		name: 'PATCH a body over 256 bytes',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: null, pad: 'x'.repeat(300) },
	},
	{
		name: 'PATCH history',
		method: 'PATCH',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
		json: { after: null },
	},
	{
		name: 'PATCH history, a missing video',
		method: 'PATCH',
		path: `/api/playlists/HL/videos/${seeded(9)}`,
		json: { after: null },
	},
	{
		name: 'PATCH in Liked',
		method: 'PATCH',
		path: `/api/playlists/LL/videos/${LL_VIDEO}`,
		json: { after: null },
	},
	{
		name: 'PATCH in my long playlist',
		method: 'PATCH',
		path: `/api/playlists/${LONG}/videos/${seeded(103)}`,
		json: { after: seeded(160) },
	},
	{
		name: 'PATCH in bob’s playlist',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
		json: { after: null },
	},
	{
		name: 'PATCH in bob’s playlist, bad JSON (ownership first)',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
		text: '{',
	},
	{
		name: 'PATCH a bad video id',
		method: 'PATCH',
		path: '/api/playlists/WL/videos/bad',
		json: { after: null },
	},
	...guarded('PATCH a move', 'PATCH', `/api/playlists/WL/videos/${WL_VIDEO}`, { after: null }),
	{ name: 'GET Watch later after moving', path: '/api/playlists/WL' },
	{ name: 'GET the long playlist after moving', path: `/api/playlists/${LONG}` },
]

const WATCH = seeded(10)

const watched: Step[] = [
	{
		name: 'PATCH a position',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 30 },
	},
	{
		name: 'PATCH a fractional position',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 30.25 },
	},
	{
		name: 'PATCH a position past the end',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 99_999 },
	},
	{
		name: 'PATCH a position of -0',
		method: 'PATCH',
		path: `/api/watch/${seeded(11)}`,
		text: '{"progress":-0}',
	},
	{
		name: 'PATCH a position of 1e400',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		text: '{"progress":1e400}',
	},
	{
		name: 'PATCH a position of -1e400',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		text: '{"progress":-1e400}',
	},
	{
		name: 'PATCH a negative position',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: -1 },
	},
	{
		name: 'PATCH a string position',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: '3' },
	},
	{
		name: 'PATCH a null position',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: null },
	},
	{
		name: 'PATCH a seeded watch’s position',
		method: 'PATCH',
		path: `/api/watch/${seeded(3)}`,
		json: { progress: 5 },
	},
	{
		name: 'PATCH a livestream’s position',
		method: 'PATCH',
		path: `/api/watch/${LIVE_VIDEO}`,
		json: { progress: 5 },
	},
	{
		name: 'PATCH an unknown video’s position',
		method: 'PATCH',
		path: `/api/watch/${UNKNOWN_VIDEO}`,
		json: { progress: 5 },
	},
	{
		name: 'PATCH a stub’s position',
		method: 'PATCH',
		path: `/api/watch/${STUB_VIDEO}`,
		json: { progress: 5 },
	},
	{ name: 'PATCH a like', method: 'PATCH', path: `/api/watch/${WATCH}`, json: { rating: 1 } },
	{
		name: 'PATCH the same like',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { rating: 1 },
	},
	{ name: 'PATCH a dislike', method: 'PATCH', path: `/api/watch/${WATCH}`, json: { rating: -1 } },
	{ name: 'PATCH no rating', method: 'PATCH', path: `/api/watch/${WATCH}`, json: { rating: 0 } },
	{
		name: 'PATCH a rating of -0',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		text: '{"rating":-0}',
	},
	{
		name: 'PATCH a rating of 2',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { rating: 2 },
	},
	{
		name: 'PATCH a rating of 1.0',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		text: '{"rating":1.0}',
	},
	{
		name: 'PATCH a string rating',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { rating: '1' },
	},
	{
		name: 'PATCH a first position',
		method: 'PATCH',
		path: `/api/watch/${seeded(52)}`,
		json: { progress: 7 },
	},
	{
		name: 'PATCH a first watch',
		method: 'PATCH',
		path: `/api/watch/${seeded(51)}`,
		json: { played: true },
	},
	{
		name: 'PATCH a first watched',
		method: 'PATCH',
		path: `/api/watch/${seeded(53)}`,
		json: { watched: true },
	},
	{
		name: 'PATCH a watch',
		method: 'PATCH',
		path: `/api/watch/${seeded(12)}`,
		json: { played: true },
	},
	{
		name: 'PATCH a watch again',
		method: 'PATCH',
		path: `/api/watch/${seeded(12)}`,
		json: { played: true },
	},
	{
		name: 'PATCH played: false',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { played: false },
	},
	{
		name: 'PATCH watched',
		method: 'PATCH',
		path: `/api/watch/${seeded(13)}`,
		json: { watched: true },
	},
	{ name: 'PATCH watched: 1', method: 'PATCH', path: `/api/watch/${WATCH}`, json: { watched: 1 } },
	{
		name: 'PATCH everything at once',
		method: 'PATCH',
		path: `/api/watch/${seeded(14)}`,
		json: { rating: 1, played: true, progress: 12, watched: true },
	},
	{
		name: 'PATCH everything wrong at once',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { rating: 5, played: 1, progress: 'x', watched: 0 },
	},
	{ name: 'PATCH nothing', method: 'PATCH', path: `/api/watch/${WATCH}`, json: {} },
	{ name: 'PATCH unknown keys', method: 'PATCH', path: `/api/watch/${WATCH}`, json: { foo: 1 } },
	{ name: 'PATCH an array', method: 'PATCH', path: `/api/watch/${WATCH}`, json: [1] },
	{ name: 'PATCH a number', method: 'PATCH', path: `/api/watch/${WATCH}`, json: 1 },
	{ name: 'PATCH bad JSON', method: 'PATCH', path: `/api/watch/${WATCH}`, text: '{"progress":' },
	{ name: 'PATCH no body', method: 'PATCH', path: `/api/watch/${WATCH}` },
	{
		name: 'PATCH a body over 1 KiB',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 1, pad: 'x'.repeat(1100) },
	},
	{
		name: 'PATCH a like of an unknown video (Bun)',
		method: 'PATCH',
		path: `/api/watch/${UNKNOWN_VIDEO}`,
		json: { rating: 1 },
	},
	{
		name: 'PATCH a watch of a stub (Bun)',
		method: 'PATCH',
		path: `/api/watch/${STUB_VIDEO}`,
		json: { played: true },
	},
	{
		name: 'PATCH a bad video id',
		method: 'PATCH',
		path: '/api/watch/perf0000001',
		json: { progress: 1 },
	},
	{
		name: 'PATCH a bad video id and a bad body',
		method: 'PATCH',
		path: '/api/watch/bad',
		text: '{',
	},
	{
		name: 'PATCH a like as bob',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		as: 'bob',
		json: { rating: 1 },
	},
	{
		name: 'PATCH a position bearer, no Origin',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		bearer: true,
		headers: { origin: null },
		json: { progress: 40 },
	},
	...guarded('PATCH /api/watch', 'PATCH', `/api/watch/${WATCH}`, { progress: 1 }),
	{ name: 'GET /api/watch (Bun)', path: `/api/watch/${WATCH}` },
	{
		name: 'GET /api/playlists?contains after the patches',
		path: `/api/playlists?contains=${seeded(14)}`,
	},
	...lists,
]

/** The writes again with watch history, then positions, turned off. */
const private_: Step[] = [
	preferences('preferences: no saved positions', { savePlayerPosition: false }),
	{
		name: 'PATCH a position, positions off',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 50 },
	},
	{
		name: 'PATCH watched, positions off',
		method: 'PATCH',
		path: `/api/watch/${seeded(15)}`,
		json: { watched: true },
	},
	{
		name: 'PATCH a like, positions off',
		method: 'PATCH',
		path: `/api/watch/${seeded(15)}`,
		json: { rating: 1 },
	},
	{ name: 'GET history, positions off', path: '/api/playlists/HL' },
	{ name: 'GET /api/playlists?items=2, positions off', path: '/api/playlists?items=2' },
	{
		name: 'PUT into history, positions off',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(16)}`,
	},
	preferences('preferences: no history', { watchHistory: false, savePlayerPosition: true }),
	{
		name: 'PATCH a position, history off',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 60 },
	},
	{
		name: 'PATCH everything, history off',
		method: 'PATCH',
		path: `/api/watch/${seeded(17)}`,
		json: { rating: -1, played: true, progress: 1, watched: true },
	},
	{
		name: 'PUT into history, history off',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(17)}`,
	},
	{
		name: 'PUT a stub into history, history off (Bun)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${STUB_VIDEO}`,
	},
	{
		name: 'PUT into Watch later, history off',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(17)}`,
	},
	{ name: 'GET history, history off', path: '/api/playlists/HL' },
	{
		name: 'DELETE from history, history off',
		method: 'DELETE',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
	},
	preferences('preferences: history back', { watchHistory: true }),
	{ name: 'GET history, history back', path: '/api/playlists/HL?q=video' },
]

const removed: Step[] = [
	{
		name: 'DELETE from Watch later',
		method: 'DELETE',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
	},
	{ name: 'DELETE it again', method: 'DELETE', path: `/api/playlists/WL/videos/${WL_VIDEO}` },
	{ name: 'DELETE from Liked', method: 'DELETE', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{
		name: 'DELETE from Liked, not in it',
		method: 'DELETE',
		path: `/api/playlists/LL/videos/${seeded(9)}`,
	},
	{ name: 'DELETE from history', method: 'DELETE', path: `/api/playlists/HL/videos/${seeded(20)}` },
	{
		name: 'DELETE an unknown video',
		method: 'DELETE',
		path: `/api/playlists/WL/videos/${UNKNOWN_VIDEO}`,
	},
	{
		name: 'DELETE from bob’s playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
	},
	{
		name: 'DELETE from bob’s private playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PRIVATE}/videos/${seeded(30)}`,
	},
	{ name: 'DELETE a bad video id', method: 'DELETE', path: '/api/playlists/WL/videos/x' },
	...guarded('DELETE from Watch later', 'DELETE', `/api/playlists/WL/videos/${seeded(4)}`),
	{
		name: 'DELETE every video of my playlist',
		method: 'DELETE',
		path: `/api/playlists/${MINE}/videos`,
	},
	{ name: 'DELETE every like', method: 'DELETE', path: '/api/playlists/LL/videos' },
	{ name: 'DELETE every like again', method: 'DELETE', path: '/api/playlists/LL/videos' },
	{ name: 'DELETE the history', method: 'DELETE', path: '/api/playlists/HL/videos' },
	{
		name: 'DELETE every video of bob’s playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PUBLIC}/videos`,
	},
	{
		name: 'DELETE every video of no playlist',
		method: 'DELETE',
		path: '/api/playlists/PL-nothing-here/videos',
	},
	{ name: 'DELETE every video, bad id', method: 'DELETE', path: '/api/playlists/!/videos' },
	...guarded('DELETE every video', 'DELETE', '/api/playlists/WL/videos'),
	{
		name: 'DELETE every like as bob',
		method: 'DELETE',
		path: '/api/playlists/LL/videos',
		as: 'bob',
	},
	{ name: 'GET history after clearing', path: '/api/playlists/HL' },
	...lists,
]

/**
 * `progress`: a burst of 60, then one a second; a rating alone spends none. Bob's bucket is
 * untouched until here, so the burst runs out at the same request in both stacks: each stack has
 * its own bucket, and a long run of refusals would leave room for a refill to land between the two
 * requests of a pair.
 */
const limited: Step[] = [
	{
		name: 'PATCH positions until limited',
		method: 'PATCH',
		path: `/api/watch/${seeded(18)}`,
		as: 'bob',
		json: { progress: 1 },
		repeat: 62,
	},
	{
		name: 'PUT into history, limited',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(19)}`,
		as: 'bob',
	},
	{
		name: 'PATCH a like, limited bucket',
		method: 'PATCH',
		path: `/api/watch/${seeded(19)}`,
		as: 'bob',
		json: { rating: 1 },
	},
	{
		name: 'PUT into Watch later, limited bucket',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(19)}`,
		as: 'bob',
	},
	{
		name: 'PATCH a position as alice, her own bucket',
		method: 'PATCH',
		path: `/api/watch/${seeded(18)}`,
		json: { progress: 2 },
	},
]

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
		playlistRow(MINE, ALICE_ID, 'Mine', 'private', 10),
		playlistRow(MINE_PUBLIC, ALICE_ID, 'Mine in public', 'public', 11),
		playlistRow(DOOMED, ALICE_ID, 'Doomed', 'private', 12),
		playlistRow(LONG, ALICE_ID, 'Long', 'private', 13),
		playlistRow(BOB_PUBLIC, BOB_ID, 'Bob in public', 'public', 14),
		playlistRow(BOB_PRIVATE, BOB_ID, 'Bob in private', 'private', 15),
		playlistRow(BOB_UNLISTED, BOB_ID, 'Bob unlisted', 'unlisted', 16),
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
		`INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('LL${ALICE_ID}', '${seeded(24)}', 'a0', 5)`, // the trigger rates it
	],
	// The ids `POST /api/playlists` makes up: 16 of `[a-z0-9]`, never a seeded user's
	volatile: [/(?<![\w-])(?!perf\d{12}(?![\w-]))[a-z0-9]{16}(?![\w-])/gu],
	steps: [
		...reads,
		...created,
		...updated,
		...added,
		...moved,
		...watched,
		...private_,
		...removed,
		...limited,
	],
}

/* What the `api:library` contract steps share: the seeded rows they name, and step builders. */
import { Buffer } from 'node:buffer'

import type { Json, Step } from '../../lib/script'

/** Seeded video `n * 10`: its id ends in `0`, so it passes `isVideoId`. Alice watched 0–9, bob 10–19. */
export function seeded(n: number): string {
	return `perf${String(n).padStart(6, '0')}0`
}

/** Not in the database: Bun fetches it (and fails, the upstream is unreachable). */
export const UNKNOWN_VIDEO = 'dQw4w9WgXcQ'

/** A stub: a row the refresh job never filled (`updatedAt` null). */
export const STUB_VIDEO = 'stubvideo0A'

/** A livestream: positions are never saved for it. */
export const LIVE_VIDEO = seeded(25)

/** Titled with LIKE's wildcards. */
export const WILD_VIDEO = seeded(26)

/** Alice's playlists made by the setup; bob's likewise. */
export const MINE = 'PL-alice-mine'

export const MINE_PUBLIC = 'PL-alice-public'

export const DOOMED = 'PL-alice-doomed'

export const LONG = 'PL-alice-long'

export const BOB_PUBLIC = 'PL-bob-public'

export const BOB_PRIVATE = 'PL-bob-private'

export const BOB_UNLISTED = 'PL-bob-unlisted'

/** No such library playlist: a YouTube id, which Bun looks up. */
export const YOUTUBE_PLAYLIST = 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'

/** In Watch later, then moved around. */
export const WL_VIDEO = seeded(2)

/** Liked, then moved and unliked. */
export const LL_VIDEO = seeded(3)

/** The video the watch patches write. */
export const WATCH = seeded(10)

/** `'a0'`…`'az'` then `'b00'`…: valid fractional-indexing keys in ascending order. */
export function ranks(count: number): string[] {
	const digits = Array.from({ length: 62 }, (_, index) =>
		'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.charAt(index),
	)

	const keys = digits.map((digit) => `a${digit}`)

	for (const first of digits) {
		for (const second of digits) {
			keys.push(`b${first}${second}`)
		}
	}

	return keys.slice(0, count)
}

/** `encodeCursor('<kind>:<id>', { rank })`. */
export function cursor(playlistId: string, rank: string, kind = 'playlist-entries'): string {
	const json = JSON.stringify({ k: `${kind}:${playlistId}`, p: { rank } })

	return `sv1.${Buffer.from(json).toString('base64url')}`
}

export function preferences(name: string, changes: Record<string, Json>): Step {
	return { name, method: 'PATCH', path: '/api/account/preferences', json: changes }
}

export const lists: Step[] = [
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

/** A write: its name, method, path and optional JSON body. */
export interface Write {
	name: string
	method: string
	path: string
	json?: Json
}

/** The auth and CSRF failures every write shares. */
export function guarded({ name, method, path, json }: Write): Step[] {
	const base = json === undefined ? { method, path } : { method, path, json }

	return [
		{ ...base, name: `${name} anonymous`, as: 'anonymous' },
		{ ...base, name: `${name} revoked`, as: 'revoked' },
		{ ...base, name: `${name} garbage bearer`, as: 'garbage', headers: { origin: null } },
		{ ...base, name: `${name} without Origin`, headers: { origin: null } },
		{ ...base, name: `${name} from another site`, headers: { origin: 'https://evil.example' } },
		{ ...base, name: `${name} Invidious token`, as: 'invidious' },
	]
}

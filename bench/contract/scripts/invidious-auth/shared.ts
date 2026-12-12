/* What the `api:invidious-auth` script's steps share: ids, tokens, contracts and step shapes. */
import { Buffer } from 'node:buffer'

import { authFeedContract } from '../../../../packages/app/src/server/invidious/contracts/auth-feed'
import { authHistoryContract } from '../../../../packages/app/src/server/invidious/contracts/auth-history'
import {
	invidiousPlaylistContract,
	playlistVideoContract,
} from '../../../../packages/app/src/server/invidious/contracts/auth-playlist'
import { subscriptionsContract } from '../../../../packages/app/src/server/invidious/contracts/subscriptions'
import { contract } from '../../lib/contract'
import type { Step } from '../../lib/script'

/** Upstream's error body as both stacks write it, `{"error":"…"}` and nothing else. */
const ERROR_BODY = /^\{"error":"(?:[^"\\]|\\.)*"\}$/u

/** Upstream's error body (the app has no contract for it), or none: a write that succeeds answers 204. */
export function failed(body: string): string | null {
	return body === '' || ERROR_BODY.test(body) ? null : `not { error }: ${body.slice(0, 80)}`
}

export const feedDocument = contract(authFeedContract)

export const historyDocument = contract(authHistoryContract)

export const playlistDocument = contract(invidiousPlaylistContract)

export const playlistList = contract(invidiousPlaylistContract.array())

export const entryDocument = contract(playlistVideoContract)

export const subscriptionList = contract(subscriptionsContract)

/** Made once: both stacks start from the same copy. Before the run's window, so never normalised. */
export const FRESH = Date.now()

export const DAY = 86_400_000

/** Seeded video `n * 10` (`perf` and seven digits): `isVideoId` takes ids ending in `0`. */
export function seeded(n: number): string {
	return `perf${String(n).padStart(6, '0')}0`
}

/** A seeded video by its own number, `perf` and seven digits: channel `n / 20`, upload `n % 20`. */
export function upload(n: number): string {
	return `perf${String(n).padStart(7, '0')}`
}

export function channel(index: number): string {
	return `UC${String(index).padStart(22, '0')}`
}

/**
 * Not in the database: Bun fetches it (and fails, the upstream is unreachable). No other script
 * uses it, so Bun's memory of an earlier failed fetch can't differ between the stacks.
 */
export const UNKNOWN_VIDEO = 'jNQXAC9IVRw'

/** A row the refresh job never filled (`updatedAt` null): Bun fetches it first, then adds it. */
export const STUB_VIDEO = 'ivstubvid0A'

export const MINE = 'IV-alice-mine'

export const LONG = 'IV-alice-long'

export const DOOMED = 'IV-alice-doomed'

export const BOB_PUBLIC = 'IV-bob-public'

export const BOB_PRIVATE = 'IV-bob-private'

export const BOB_UNLISTED = 'IV-bob-unlisted'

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

/** `indexId(rank)`: the key's bytes in uppercase hex. */
export function indexId(rank: string): string {
	return Buffer.from(rank).toString('hex').toUpperCase()
}

/** An Invidious API token (`svt_` and 43 URL-safe characters) of Alice's, stored by its hash. */
export function token(name: string): string {
	return `svt_${name.padEnd(43, '0')}`
}

export const SCOPED = token('contractScopedFeedAndPlaylists')

/** A stored scope without `:`, which `scopeIncludesScope` throws on. */
export const BROKEN = token('contractBrokenScope')

/** Alice's API token with every scope (`as: 'invidious'`). */
export function iv(step: Omit<Step, 'as'>): Step {
	return { ...step, as: 'invidious' }
}

/** As `as`, by the session cookie, the way the web app's own pages could call the API. */
export function cookie(step: Step): Step {
	return { as: 'alice', ...step }
}

export function withToken(value: string, step: Step): Step {
	return {
		...step,
		as: 'anonymous',
		headers: { ...step.headers, authorization: `Bearer ${value}` },
	}
}

/** A write with Alice's token, a JSON body and, unless it says otherwise, an error contract. */
export function write(step: Omit<Step, 'as'>): Step {
	return iv({ contract: failed, ...step })
}

/** The id `iv: create` answered with. */
export const CREATED = '{{ivCreated}}'

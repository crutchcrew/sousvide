import { CryptoHasher } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

import {
	isSponsorBlockAction,
	isSponsorBlockCategory,
	SPONSORBLOCK_ACTIONS,
	SPONSORBLOCK_CATEGORIES,
	type SponsorBlockSegment,
} from '#/lib/sponsorblock'

import { cachedFor } from './cache'
import { config } from './config'
import { readBounded } from './guard-body'

/** Few segments per video and a short body; the cap only protects us from a misbehaving mirror. */
const MAX_BYTES = 1024 * 1024

const TIMEOUT_MS = 1500

const FOUND_TTL_MS = 60 * 60_000

const EMPTY_TTL_MS = 15 * 60_000

const BACKOFF_MS = 5 * 60_000

/** Characters of the SHA-256 hex digest sent to the server: the API returns every video sharing them. */
const HASH_PREFIX_LENGTH = 4

/**
 * SponsorBlock being unreachable is service-wide, like Return YouTube Dislike: while this is in the
 * future, lookups answer "no segments" without touching the network.
 */
let downUntil = 0

const responseSchema = type({
	videoID: 'string',
	segments: type({
		category: 'string',
		actionType: 'string',
		segment: ['number >= 0', 'number >= 0'],
		UUID: 'string > 0',
	}).array(),
}).array()

/** Milliseconds are plenty for a seek bar and keep the payload small. */
function round(seconds: number): number {
	return Math.round(seconds * 1000) / 1000
}

function hashPrefix(videoId: string): string {
	return new CryptoHasher('sha256').update(videoId).digest('hex').slice(0, HASH_PREFIX_LENGTH)
}

async function fetchSegments(baseUrl: string, videoId: string): Promise<SponsorBlockSegment[]> {
	const params = new URLSearchParams({
		categories: JSON.stringify(SPONSORBLOCK_CATEGORIES),
		actionTypes: JSON.stringify(SPONSORBLOCK_ACTIONS),
	})

	const response = await fetch(
		`${baseUrl}/api/skipSegments/${hashPrefix(videoId)}?${params.toString()}`,
		{
			headers: { accept: 'application/json', 'user-agent': 'sousvide' },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		},
	)

	// 404 is the API's way of saying nothing is flagged for this prefix.
	if (response.status === 404) {
		await response.body?.cancel()

		return []
	}

	if (!response.ok) {
		await response.body?.cancel()
	}

	invariant(response.ok, () => `SponsorBlock ${response.status}`)

	const declared = Number(response.headers.get('content-length') ?? 0)
	invariant(declared <= MAX_BYTES, 'SponsorBlock response too large')

	const body: unknown = JSON.parse(new TextDecoder().decode(await readBounded(response, MAX_BYTES)))
	const parsed = responseSchema(body)
	invariant(!(parsed instanceof type.errors), 'SponsorBlock unexpected shape')

	// The prefix matches other videos too; keep only this one's.
	return parsed
		.filter((entry) => entry.videoID === videoId)
		.flatMap((entry) => entry.segments)
		.flatMap(({ category, actionType, segment: [start, end], UUID }) =>
			isSponsorBlockCategory(category) &&
			isSponsorBlockAction(actionType) &&
			/* Ranges to skip or mute need a length; labels and points sit at one time. */
			(end > start || ((actionType === 'full' || actionType === 'poi') && end === start))
				? [{ id: UUID, category, action: actionType, start: round(start), end: round(end) }]
				: [],
		)
		.toSorted((a, b) => a.start - b.start)
}

/**
 * The viewer-flagged segments of a video, read-only and server-side: only the four-character hash
 * prefix leaves the server, and nothing is submitted back. Failures answer `[]` and pause lookups for
 * five minutes, so a SponsorBlock outage never reaches the watch page. An empty `baseUrl` disables
 * the feature without a request.
 */
export async function getSponsorBlockSegments(
	videoId: string,
	baseUrl = config.sponsorblockUrl,
): Promise<SponsorBlockSegment[]> {
	if (baseUrl === '' || Date.now() < downUntil) {
		return []
	}

	try {
		return await cachedFor(
			`sponsorblock:${baseUrl}:${videoId}`,
			(segments) => (segments.length > 0 ? FOUND_TTL_MS : EMPTY_TTL_MS),
			// oxlint-disable-next-line typescript/promise-function-async
			() => fetchSegments(baseUrl, videoId),
		)
	} catch (error) {
		invariant.warn('[sponsorblock]', videoId, error)
		downUntil = Date.now() + BACKOFF_MS

		return []
	}
}

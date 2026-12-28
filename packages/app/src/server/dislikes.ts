import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

import { cached } from './cache'
import { config } from './config'
import { readBounded } from './guard-body'

/** 1.5 s — brief spec max. The fetch runs in parallel so this is the worst-case add to the page. */
const RYD_TIMEOUT_MS = 1500

/**
 * Hard cap on the RYD response body, enforced while reading. A few hundred bytes in practice; 4 kB
 * is generous.
 */
const RYD_MAX_BYTES = 4096

// oxlint-disable-next-line eslint/no-inline-comments
const DISLIKE_SUCCESS_TTL = 6 * 60 * 60_000 // 6 h — same as video_details

// oxlint-disable-next-line eslint/no-inline-comments
const DISLIKE_FAILURE_TTL = 5 * 60_000 // 5 min — retry window after failure

/**
 * RYD being unreachable is a service-wide condition: every video request would
 * time out. A single timestamp covers the whole instance. While `rydDownUntil`
 * is in the future every `getDislikeCount` call returns null immediately without
 * touching the network.
 */
let rydDownUntil = 0

const responseSchema = type({ dislikes: 'number' })

async function fetchDislikeCount(baseUrl: string, videoId: string): Promise<number> {
	const response = await fetch(`${baseUrl}/votes?videoId=${encodeURIComponent(videoId)}`, {
		signal: AbortSignal.timeout(RYD_TIMEOUT_MS),
	})

	if (!response.ok) {
		await response.body?.cancel()
	}

	invariant(response.ok, () => `RYD ${response.status}`)

	const body: unknown = JSON.parse(
		new TextDecoder().decode(await readBounded(response, RYD_MAX_BYTES)),
	)

	const parsed = responseSchema(body)
	invariant(!(parsed instanceof type.errors), 'RYD unexpected shape')

	return parsed.dislikes
}

/**
 * Returns the dislike count for a video from Return YouTube Dislike (read-only,
 * server-side only — no user data is sent). Null on any failure.
 *
 * Caching: a successful count is cached for 6 h alongside the video details. Any
 * failure sets a service-wide backoff (`rydDownUntil`) for 5 min so all videos
 * skip the network until RYD is expected to recover, rather than paying the 1.5 s
 * timeout on every watch page load.
 *
 * With `enabled` false (the instance turned the source off) it answers null without a request.
 */
export async function getDislikeCount(
	videoId: string,
	enabled = config.youtubeDislikesEnabled,
	baseUrl = config.youtubeDislikesUrl,
): Promise<number | null> {
	// Service-wide backoff: skip the network for all videos while RYD is down.
	if (!enabled || Date.now() < rydDownUntil) {
		return null
	}

	try {
		// oxlint-disable-next-line typescript/promise-function-async
		return await cached(`dislike:count:${baseUrl}:${videoId}`, DISLIKE_SUCCESS_TTL, () =>
			fetchDislikeCount(baseUrl, videoId),
		)
	} catch {
		// Any failure is treated as a service-wide outage; backoff for 5 min.
		rydDownUntil = Date.now() + DISLIKE_FAILURE_TTL

		return null
	}
}

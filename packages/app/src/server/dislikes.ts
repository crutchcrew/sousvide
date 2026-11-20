import { invariant } from '@crutchcrew/invariant'

import { cached } from './cache'
import { config } from './config'

/** 1.5 s — brief spec max. The fetch runs in parallel so this is the worst-case add to the page. */
const RYD_TIMEOUT_MS = 1500

/**
 * Hard cap on the RYD response body. A few hundred bytes in practice; 4 kB is generous.
 * Checked against Content-Length before buffering, and enforced byte-by-byte while reading.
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

// oxlint-disable-next-line eslint/max-statements
async function fetchDislikeCount(baseUrl: string, videoId: string): Promise<number> {
	const controller = new AbortController()

	const timer = setTimeout(() => {
		controller.abort()
	}, RYD_TIMEOUT_MS)

	try {
		const url = `${baseUrl}/votes?videoId=${encodeURIComponent(videoId)}`
		const res = await fetch(url, { signal: controller.signal })
		invariant(res.ok, () => `RYD ${res.status}`)

		// Reject early if Content-Length already exceeds the cap.
		const contentLength = res.headers.get('content-length')
		const tooLarge = contentLength !== null && Number(contentLength) > RYD_MAX_BYTES

		if (tooLarge) {
			await res.body?.cancel()
		}

		invariant(!tooLarge, 'RYD response too large')

		// Stream the body and abort once the cap is exceeded so we never buffer
		// more than RYD_MAX_BYTES. The AbortController signal keeps the 1.5 s
		// timeout active for the entire body read.
		const reader = res.body?.getReader()
		invariant(reader, 'RYD no body')
		const chunks: Uint8Array[] = []
		let total = 0

		// oxlint-disable-next-line typescript/no-unnecessary-condition
		while (true) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			const { done, value } = await reader.read()

			if (done) {
				break
			}

			total += value.length

			if (total > RYD_MAX_BYTES) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await reader.cancel()
			}

			invariant(total <= RYD_MAX_BYTES, 'RYD response too large')
			chunks.push(value)
		}

		let text: string

		if (chunks.length === 1) {
			text = new TextDecoder().decode(chunks[0])
		} else {
			const merged = new Uint8Array(total)
			let offset = 0

			for (const chunk of chunks) {
				merged.set(chunk, offset)
				offset += chunk.length
			}

			text = new TextDecoder().decode(merged)
		}

		const data: unknown = JSON.parse(text)
		invariant(
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			typeof data === 'object' &&
				data !== null &&
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-runtime-typeof, anti-slop/no-unsafe-dictionary-type, anti-slop/require-safety-comment-for-type-assertion
				typeof (data as Record<string, unknown>).dislikes === 'number',
			'RYD unexpected shape',
		)

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		return (data as { dislikes: number }).dislikes
	} finally {
		clearTimeout(timer)
	}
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

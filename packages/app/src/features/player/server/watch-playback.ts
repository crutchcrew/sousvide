import { invariant } from '@crutchcrew/invariant'

import { cachedFor } from '#/server/cache'
import { videoplaybackUrl } from '#/server/invidious/media-urls'
import type { DocumentFormat } from '#/server/video-document-types'
import { YoutubeBlockedError } from '#/server/youtube'

import type { Playback, Protocol, WatchPart, WatchPartError } from '../api'
import { resolvePlayback, UnplayableError } from './resolve'
import type { WatchContext } from './watch-parts'

/** The itag 18 URL lives about six hours; stop offering it this long before YouTube stops serving it. */
const PROGRESSIVE_MARGIN_MS = 10 * 60_000

const NO_PROGRESSIVE_TTL_MS = 60 * 60_000

/*
 * The progressive format of a video, kept until shortly before its URL expires. The video document
 * that carries it is cached for ten minutes only, and a player reloading its playback an hour into
 * a video must not wait for three YouTube requests to learn a URL it already had. Wrapped in an
 * object because the cache keeps a null for five minutes at most. Null when the document fails:
 * playback does not depend on it.
 */
async function progressiveFormat({
	videoId,
	sources,
}: WatchContext): Promise<DocumentFormat | null> {
	try {
		const { format } = await cachedFor(
			`video:progressive:${videoId}`,
			(cached) =>
				cached.format === null
					? NO_PROGRESSIVE_TTL_MS
					: Math.max(0, cached.format.expire * 1000 - Date.now() - PROGRESSIVE_MARGIN_MS),
			async () => {
				const { progressive } = await sources.document()

				return { format: progressive }
			},
		)

		return format
	} catch {
		return null
	}
}

/**
 * The `playback` part: what the server resolved, plus the progressive format. Playback is resolved
 * whatever `video.playability` says: that verdict is the VISIONOS client's, and the SABR path
 * plays videos that client refuses.
 */
export async function playbackPart(
	context: WatchContext,
	protocol: Protocol | undefined,
): Promise<Playback> {
	const { videoId, viewer, origin, now } = context

	const [resolved, format] = await Promise.all([
		resolvePlayback(videoId, protocol),
		progressiveFormat(context),
	])

	return {
		...resolved,
		progressive:
			format === null
				? null
				: {
						url: videoplaybackUrl(origin, {
							upstreamUrl: format.url,
							videoId,
							userId: viewer?.id,
							now,
						}),
						mimeType: format.mimeType,
						width: format.width ?? 0,
						height: format.height ?? 0,
					},
	}
}

/** Why a part failed, for `errors`. Anything YouTube did not explain is logged and reported as `UPSTREAM`. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A caught value.
export function partError(videoId: string, part: WatchPart, error: unknown): WatchPartError {
	if (error instanceof YoutubeBlockedError) {
		return {
			code: 'BLOCKED',
			message: 'YouTube is blocking this server right now. Try again later.',
		}
	}

	if (error instanceof UnplayableError) {
		return { code: 'UNPLAYABLE', message: error.reason }
	}

	invariant.error(`[watch] ${videoId} ${part}`, error)

	return { code: 'UPSTREAM', message: 'This could not be loaded. Try again.' }
}

/**
 * Why playback failed. YouTube refuses an upcoming stream like any unplayable video; the video
 * document tells them apart, and its playability reason is the wording the viewer reads
 * ("This live event will begin in 29 hours.").
 */
export async function playbackError(
	context: WatchContext,
	// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A caught value.
	error: unknown,
): Promise<WatchPartError> {
	const refusal = partError(context.videoId, 'playback', error)

	if (refusal.code !== 'UNPLAYABLE') {
		return refusal
	}

	const document = await context.sources.document().catch(() => null)

	return document?.isUpcoming === true
		? { code: 'UPCOMING', message: document.playability.reason ?? refusal.message }
		: refusal
}

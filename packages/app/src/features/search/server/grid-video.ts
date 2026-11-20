import { Misc, YTNodes } from 'youtubei.js'

import type { VideoCardData } from '#/lib/video-card'
import { fromLockupVideo } from '#/server/video-card'
import { parseDuration, parseRelativeDate, parseViewCount } from '#/server/youtube'

/** The byline's channel. The parser leaves it undefined, despite its type, when YouTube sends no `shortBylineText`. */
export function gridVideoAuthor(node: YTNodes.GridVideo): Misc.Author | null {
	return node.author instanceof Misc.Author ? node.author : null
}

/**
 * Maps a `GridVideo` (`gridVideoRenderer`, the item of a shelf's grid) to VideoCardData. The Gaming
 * channel's trending tab answers only these (measured 2026-11-14), and upstream's extractor reads
 * them as it reads `videoRenderer`. A grid item names its views in full ("6,586,856 views"), marks
 * a stream that is live now by its time overlay's `LIVE` style, and has no channel avatar.
 */
export function parseGridVideo(node: YTNodes.GridVideo, now = Date.now()): VideoCardData | null {
	if (!node.video_id) {
		return null
	}

	const author = gridVideoAuthor(node)

	const isLive = node.thumbnail_overlays.some(
		(overlay) => overlay.is(YTNodes.ThumbnailOverlayTimeStatus) && overlay.style === 'LIVE',
	)

	const handle = /^\/@(?<handle>[^/?#]+)/u.exec(author?.endpoint?.metadata.url ?? '')?.groups
		?.handle

	return fromLockupVideo({
		id: node.video_id,
		title: node.title.text ?? '',
		type: isLive ? 'livestream' : 'video',
		membersOnly: false,
		durationSeconds: parseDuration(node.duration?.text ?? ''),
		scheduledAt: node.upcoming?.getTime() ?? null,
		views: parseViewCount(node.views.text),
		uploadedAt: parseRelativeDate(node.published.text, now),
		channelId: author?.id ?? null,
		channelName: author?.name ?? null,
		channelHandle: handle ?? null,
		avatarUrl: null,
	})
}

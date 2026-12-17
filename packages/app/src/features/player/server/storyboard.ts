import type { PlayerStoryboard } from '@sousvide/player/storyboard'

import { parseStoryboards, type Storyboard } from '#/server/invidious/storyboards'
import type { VideoDocument } from '#/server/video-document-types'

/** The widest frame the thumbnail shows, in pixels: a 320 px frame is sharp at twice its 160 px size. */
const MAX_FRAME_WIDTH = 320

/** The largest level whose frames are no wider than `MAX_FRAME_WIDTH`, or null when every level is wider. */
export function pickStoryboardLevel(levels: readonly Storyboard[]): Storyboard | null {
	let best: Storyboard | null = null

	for (const level of levels) {
		if (level.width <= MAX_FRAME_WIDTH && (best === null || level.width > best.width)) {
			best = level
		}
	}

	return best
}

/** The level a video's storyboard serves; null for live streams, which have no seekable storyboard, and for videos without one. */
export function videoStoryboard(
	doc: Pick<VideoDocument, 'storyboardSpec' | 'lengthSeconds'>,
): Storyboard | null {
	// A live spec is for a moving window; only the VOD spec describes frames of a fixed video.
	return pickStoryboardLevel(parseStoryboards({ ...doc, liveStoryboardSpec: '' }))
}

/** What the player needs of a level: its geometry, without the upstream URL. */
export function playerStoryboard(level: Storyboard): PlayerStoryboard {
	return {
		width: level.width,
		height: level.height,
		columns: level.columns,
		rows: level.rows,
		count: level.count,
		interval: level.interval,
		sheets: level.imagesCount,
	}
}

/**
 * The upstream URL of one sheet, built from the video's own spec and nothing the client sent but the
 * sheet number. Null when `sheet` is not an index of the level, or the spec points off YouTube's image hosts.
 */
export function storyboardSheetUrl(level: Storyboard, sheet: number): URL | null {
	if (!Number.isSafeInteger(sheet) || sheet < 0 || sheet >= level.imagesCount) {
		return null
	}

	const url = new URL(level.url.replace('$M', `${sheet}`))

	// The spec comes from YouTube, but the proxy fetches whatever it names; keep it to YouTube's image hosts.
	if (url.protocol !== 'https:' || !url.hostname.endsWith('.ytimg.com')) {
		return null
	}

	return url
}

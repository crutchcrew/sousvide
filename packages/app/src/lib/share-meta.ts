/** The preview image of a shared link. */
export interface ShareImage {
	/** Absolute URL. */
	url: string
	width: number
	height: number
	alt: string
}

/**
 * What a page tells link previews (Slack, Discord, iMessage, X) about itself. Every URL is absolute,
 * because the crawler fetching the page has no base to resolve a relative one against.
 */
export interface ShareMeta {
	/** The plain title, without the site name suffix. */
	title: string
	description: string
	/** Canonical absolute URL, with no tracking, playback or queue parameters. */
	url: string
	type: 'website' | 'video.other'
	/** Null falls back to the site-wide preview image. */
	image: ShareImage | null
	/** Only for `video.other`. */
	video?: {
		/** Seconds; omitted for live streams and unknown lengths. */
		duration: number | null
		/** ISO 8601 date; null when unknown. */
		releaseDate: string | null
		channelName: string
	}
}

/* Hqdefault exists for every video; maxresdefault 404s for uploads below 720p and the image proxy doesn't fall back. */
export const SHARE_THUMBNAIL = { file: 'hqdefault.jpg', width: 480, height: 360 } as const

/** What link previews show before cutting a description off, as YouTube's own do. */
export const SHARE_DESCRIPTION_LENGTH = 160

/**
 * Collapses whitespace and cuts the text at a word boundary with an ellipsis so the result is at
 * most `max` characters. Text that already fits is returned as is (whitespace collapsed).
 */
export function summarize(text: string, max = SHARE_DESCRIPTION_LENGTH): string {
	const collapsed = text.replaceAll(/\s+/gu, ' ').trim()

	if (collapsed.length <= max) {
		return collapsed
	}

	const room = collapsed.slice(0, max - 1)
	const lastSpace = room.lastIndexOf(' ')
	// A single endless word has no boundary to cut at.
	const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room

	return `${cut.trimEnd()}…`
}

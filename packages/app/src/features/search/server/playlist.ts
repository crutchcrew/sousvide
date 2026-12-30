import type { YTNodes } from 'youtubei.js'

import { userPictureUrl } from '#/server/proxy-url'

export interface SearchPlaylistResult {
	id: string
	title: string
	/** Proxied thumbnail URL; null when unavailable. */
	thumbnailUrl: string | null
	/**
	 * The line under the title in YouTube's words, e.g. "Lofi Girl" and "120 videos". `name` marks what
	 * someone else named, such as the channel, which is never translated.
	 */
	meta: { text: string; name: boolean }[]
}

/**
 * Maps a playlist `LockupView` to SearchPlaylistResult; null for any other lockup.
 */
export function parseSearchPlaylist(lockup: YTNodes.LockupView): SearchPlaylistResult | null {
	if (
		lockup.content_type !== 'PLAYLIST' ||
		lockup.content_id === undefined ||
		lockup.content_id === ''
	) {
		return null
	}

	const parts = (lockup.metadata?.metadata?.metadata_rows ?? [])
		.flatMap((row) => row.metadata_parts ?? [])
		.map(({ text }) => ({ text: text?.text ?? '', linked: text?.endpoint !== undefined }))
		.filter(({ text }) => text !== '')

	const thumbnail =
		lockup.content_image && 'primary_thumbnail' in lockup.content_image
			? lockup.content_image.primary_thumbnail?.image[0]?.url
			: undefined

	return {
		id: lockup.content_id,
		title: lockup.metadata?.title?.text ?? '',
		thumbnailUrl: userPictureUrl(thumbnail ?? null, 320),
		// The channel comes first, and is a link unless the playlist has several
		meta: parts.map(({ text, linked }, index) => ({ text, name: linked || index === 0 })),
	}
}

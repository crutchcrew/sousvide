import type { VideoCardData } from '#/lib/video-card'

import type { VideoUrlOptions } from './invidious/video-formats'
import { signedAvatarUrl, signedLargeThumbnailUrl, signedThumbnailUrl } from './video.native'

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

/** A video card with the image URLs a native client can load without a credential. */
export type NativeVideoCard<Card extends VideoCardData = VideoCardData> = Card & {
	/** Signed 480x360 `hqdefault`; always loads. */
	thumbnailUrl: string
	/** Signed 1280x720 `hq720` for full-width cards; 404s below 720p, so fall back to `thumbnailUrl`. */
	thumbnailLargeUrl: string
}

/**
 * A feed card for the native API: the card as the web renders it, plus a signed `thumbnailUrl` and
 * `thumbnailLargeUrl`, with the channel avatar signed. Sign after any cache read, never inside a
 * cached shape.
 */
export function nativeVideoCard<Card extends VideoCardData>(
	card: Card,
	options: ImageOptions,
): NativeVideoCard<Card> {
	return {
		...card,
		thumbnailUrl: signedThumbnailUrl(card.id, options),
		thumbnailLargeUrl: signedLargeThumbnailUrl(card.id, options),
		channel: { ...card.channel, avatarUrl: signedAvatarUrl(card.channel.avatarUrl, options) },
	}
}

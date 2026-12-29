import { auxUrl } from './invidious/media-urls'
import { authorThumbnails } from './invidious/urls'
import type { VideoUrlOptions } from './invidious/video-formats'

/* The signed image URLs native documents carry. The video itself is the watch document's `video` part. */

/**
 * A channel avatar as sousvide's signed `/ggpht/` URL at the 176 px size the web cards use, or null
 * without one. Native documents never carry the raw YouTube or `/img/usr/` avatar paths.
 */
export function signedAvatarUrl(
	image: string | null,
	options: Pick<VideoUrlOptions, 'origin' | 'now'>,
): string | null {
	return authorThumbnails(options.origin, image, options.now, [176]).at(0)?.url ?? null
}

/**
 * The signed 480x360 `hqdefault` `/vi/` thumbnail of a video. YouTube has it for every video.
 * Native documents carry it as `thumbnailUrl` instead of leaving the client to build a YouTube
 * image URL.
 */
export function signedThumbnailUrl(
	videoId: string,
	options: Pick<VideoUrlOptions, 'origin' | 'now'>,
): string {
	return auxUrl(options.origin, `/vi/${videoId}/hqdefault.jpg`, options.now)
}

/**
 * The signed 1280x720 `hq720` `/vi/` thumbnail of a video. It 404s for uploads below 720p, so a
 * client falls back to `thumbnailUrl`. `hq720` is not in `videoThumbnails`; the `/vi/` route accepts it.
 */
export function signedLargeThumbnailUrl(
	videoId: string,
	options: Pick<VideoUrlOptions, 'origin' | 'now'>,
): string {
	return auxUrl(options.origin, `/vi/${videoId}/hq720.jpg`, options.now)
}

/** The signed 1280x720 `maxresdefault` `/vi/` thumbnail of a video; YouTube has none for older uploads. */
export function signedMaxresThumbnailUrl(
	videoId: string,
	options: Pick<VideoUrlOptions, 'origin' | 'now'>,
): string {
	return auxUrl(options.origin, `/vi/${videoId}/maxresdefault.jpg`, options.now)
}

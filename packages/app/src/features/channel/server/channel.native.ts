import type { Upload } from '#/server/channel'
import { auxUrl } from '#/server/invidious/media-urls'
import { authorThumbnails } from '#/server/invidious/urls'
import type { VideoUrlOptions } from '#/server/invidious/video-formats'
import { userPictureUrl } from '#/server/proxy-url'
import { signedAvatarUrl, signedThumbnailUrl } from '#/server/video.native'

import type { ChannelDocument } from './document'
import { bannerImages, type ChannelImage } from './images'

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

/* The width a phone header needs; the other sizes in `authorBanners` stay for larger screens. */
const BANNER_WIDTH = 1060

export type NativeChannel = Omit<ChannelDocument, 'latestVideos'> & {
	latestVideos: (Upload & { thumbnailUrl: string })[]
}

/*
 * A banner as a signed `/ggpht/` URL at one width. Banners come from the same `yt3` hosts as
 * avatars, so the relay serves them; one that is not a `yt3` URL becomes null instead of leaking.
 */
function signedBannerUrl(
	source: string | null,
	width: number,
	options: ImageOptions,
): string | null {
	const proxied = userPictureUrl(source, width)

	return proxied === null
		? null
		: auxUrl(options.origin, proxied.replace(/^\/img\/usr/u, '/ggpht'), options.now)
}

function signedBanners(source: string | null, options: ImageOptions): ChannelImage[] {
	return bannerImages(source).flatMap(({ width, height }) => {
		const url = signedBannerUrl(source, width, options)

		return url === null ? [] : [{ url, width, height }]
	})
}

function nativeUpload(
	upload: Upload,
	options: ImageOptions,
): NativeChannel['latestVideos'][number] {
	return { ...upload, thumbnailUrl: signedThumbnailUrl(upload.id, options) }
}

/** The channel document with only this instance's signed image URLs; the `about` block has none. */
export function nativeChannel(doc: ChannelDocument, options: ImageOptions): NativeChannel {
	return {
		...doc,
		avatarUrl: signedAvatarUrl(doc.avatarUrl, options),
		authorThumbnails: authorThumbnails(options.origin, doc.avatarUrl, options.now),
		bannerUrl: signedBannerUrl(doc.bannerUrl, BANNER_WIDTH, options),
		authorBanners: signedBanners(doc.bannerUrl, options),
		latestVideos: doc.latestVideos.map((upload) => nativeUpload(upload, options)),
	}
}

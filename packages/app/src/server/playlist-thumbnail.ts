import { type } from 'arktype'
import { YTNodes } from 'youtubei.js'

import { ytimgThumbnailUrl } from './proxy-url'
import { isVideoId } from './youtube'

export function playlistThumbnailView(node: YTNodes.LockupView): YTNodes.ThumbnailView | null {
	const image = node.content_image

	if (image?.is(YTNodes.CollectionThumbnailView) === true) {
		return image.primary_thumbnail
	}

	return image?.is(YTNodes.ThumbnailView) === true ? image : null
}

export function lockupPlaylistThumbnail(node: YTNodes.LockupView): string | null {
	const source = playlistThumbnailView(node)?.image.find(
		(image) => ytimgThumbnailUrl(image.url) !== null,
	)?.url

	if (source !== undefined) {
		return source
	}

	// Custom s_p covers cannot use the video thumbnail proxy; the tap command supplies a video.
	const result = type({ 'videoId?': 'string' })(
		node.renderer_context.command_context?.on_tap?.payload ?? {},
	)

	const videoId = result instanceof type.errors ? undefined : result.videoId

	return isVideoId(videoId) ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null
}

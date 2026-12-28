import { SHARE_THUMBNAIL, summarize, type ShareMeta } from '#/lib/share-meta'
import { watchUrl } from '#/lib/video-query'
import { exactCount } from '#/server/i18n/format'
import * as m from '#/server/i18n/paraglide/messages'
import { thumbnailUrl } from '#/server/proxy-url'
import { publicUrl } from '#/server/public-url'

import type { WatchDocument } from '../api'

/** The parts of the watch document a share preview is built from. */
interface Shared {
	id: string
	video: NonNullable<WatchDocument['video']>
	channel?: WatchDocument['channel']
	counts?: WatchDocument['counts']
}

/**
 * What a shared watch link previews as: the video's title, the start of its description and its
 * thumbnail. The canonical URL keeps only the video id, so a start time, queue or shuffle in the
 * shared link doesn't leak into the preview.
 */
export function watchShareMeta(
	{ id, video, channel, counts }: Shared,
	requestUrl: URL,
	publicOrigin?: string | null,
): ShareMeta {
	const description = summarize(video.description)
	const published = video.published === null ? null : new Date(video.published)
	const views = counts?.views ?? 0
	const viewsText = m.views_count(exactCount(views))
	const channelName = channel?.name ?? ''

	return {
		title: video.title,
		description: description === '' ? `${channelName} · ${viewsText}` : description,
		url: publicUrl(watchUrl({ id }), requestUrl, publicOrigin),
		type: 'video.other',
		image: {
			url: publicUrl(thumbnailUrl(id, SHARE_THUMBNAIL.file), requestUrl, publicOrigin),
			width: SHARE_THUMBNAIL.width,
			height: SHARE_THUMBNAIL.height,
			alt: video.title,
		},
		video: {
			duration: video.live?.now === true || video.lengthSeconds <= 0 ? null : video.lengthSeconds,
			releaseDate:
				published === null || Number.isNaN(published.getTime()) ? null : published.toISOString(),
			channelName,
		},
	}
}

import { cached, recordYoutubeRequest } from '#/server/cache'
import { isVideoId, withTimeout, youtube, YOUTUBE_SEARCH_TIMEOUT_MS } from '#/server/youtube'

export interface LiveStatus {
	/** Null when the video isn't live or the count is absent. Never stored: `videos.views` is the total. */
	viewers: number | null
	/** The current title: a streamer may rename the stream while it runs. */
	title: string | null
}

/**
 * Concurrent viewers of a live video, from `/next` (`videoViewCountRenderer.originalViewCount`), and its
 * current title. Cached briefly; polled from the client after the page renders so it never delays playback.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function getLiveStatus(videoId: string): Promise<LiveStatus> {
	if (!isVideoId(videoId)) {
		return Promise.reject(new Error(`invalid video id: ${videoId}`))
	}

	return cached(`video:live-status:${videoId}`, 30_000, async () => {
		recordYoutubeRequest(2)
		const client = await youtube()
		const info = await withTimeout(client.getInfo(videoId), YOUTUBE_SEARCH_TIMEOUT_MS)
		const count = info.primary_info?.view_count
		const viewers = count?.is_live === true ? (count.original_view_count ?? null) : null

		return {
			viewers,
			title: info.basic_info.title ?? null,
		}
	})
}

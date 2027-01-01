import { isQueueable, type QueueItem } from '#/lib/queue'
import type { User } from '#/server/user'

import { loadPlaylistPage } from './playlist-page'

export interface WatchQueue {
	title: string
	items: QueueItem[]
}

/** Most videos a queue holds: one page of a local playlist, about what YouTube returns. */
export const QUEUE_LIMIT = 100

/**
 * The videos of `list` that can be watched (`isQueueable`) for the watch page's queue, in the order the
 * playlist page shows them. Null when the viewer can't see the list, it is missing, or it is a mix (RD…).
 */
export async function loadQueue(user: User | null, list: string): Promise<WatchQueue | null> {
	const page = await loadPlaylistPage(user, list, null, { limit: QUEUE_LIMIT })

	if (page.kind === 'youtube') {
		return {
			title: page.header.title,
			items: page.videos
				.filter((video) => isQueueable(video))
				.map((video) => ({
					id: video.id,
					title: video.title,
					channel: video.channel.displayName,
					duration: video.duration,
				})),
		}
	}

	if (page.kind === 'local') {
		return {
			title: page.title,
			items: page.videos.flatMap((row) =>
				!isQueueable(row) || row.title === null
					? []
					: {
							id: row.videoId,
							title: row.title,
							channel: row.channelTitle ?? '',
							duration: row.duration,
						},
			),
		}
	}

	return null
}

import type { VideoCardData } from '#/lib/video-card'
import type { channelVideoContract } from '#/server/invidious/contracts/auth-feed'
import { relativeDate } from '#/server/invidious/relative-date'
import { videoThumbnails } from '#/server/invidious/urls'

export function channelVideo(
	video: VideoCardData,
	origin: string,
	now = Date.now(),
): typeof channelVideoContract.infer {
	const authorId = video.channel.id ?? ''
	const published = Math.floor((video.publishedAt ?? 0) / 1000)

	return {
		type: 'shortVideo',
		title: video.title,
		videoId: video.id,
		videoThumbnails: videoThumbnails(origin, video.id, Math.floor(now / 1000)),
		lengthSeconds: video.duration ?? 0,
		author: video.channel.displayName,
		authorId,
		authorUrl: `/channel/${authorId}`,
		published,
		publishedText: relativeDate(published, now),
		viewCount: video.views,
		liveNow: (video.type === 'livestream' || video.type === 'station') && video.startedAt !== null,
		premium: video.membersOnly,
		isUpcoming: video.scheduledAt !== null && video.startedAt === null,
	}
}

interface FeedPagination {
	limit: number
	offset: number
}

export function feedPagination(url: URL): FeedPagination {
	const rawLimit = Number(url.searchParams.get('max_results') ?? 40)
	const rawPage = Number(url.searchParams.get('page') ?? 1)
	const limit = Number.isSafeInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 40
	const page = Number.isSafeInteger(rawPage) ? Math.max(1, rawPage) : 1

	return { limit, offset: Math.min(1000, (page - 1) * limit) }
}

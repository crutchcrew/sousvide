import type { VideoInfo } from './video'
import type { PlayerResponse, VideoDocument } from './video-document-types'

export function basicMetadata(
	player: PlayerResponse,
): Pick<
	VideoDocument,
	| 'videoId'
	| 'title'
	| 'lengthSeconds'
	| 'views'
	| 'keywords'
	| 'author'
	| 'authorId'
	| 'allowRatings'
	| 'premium'
> {
	const details = player.videoDetails ?? {}

	return {
		videoId: details.videoId ?? '',
		title: details.title ?? '',
		lengthSeconds: Number(details.lengthSeconds ?? 0),
		views: Number(details.viewCount ?? 0),
		keywords: details.keywords ?? [],
		author: details.author ?? '',
		authorId: details.channelId ?? '',
		allowRatings: details.allowRatings ?? false,
		premium: details.isUnpluggedCorpus ?? false,
	}
}

export function publishMetadata(
	player: PlayerResponse,
): Pick<
	VideoDocument,
	'publishDate' | 'genre' | 'genreUrl' | 'allowedRegions' | 'isFamilyFriendly' | 'isListed' | 'paid'
> {
	const micro = player.microformat?.playerMicroformatRenderer

	return {
		publishDate: micro?.publishDate ?? micro?.uploadDate ?? '',
		genre: micro?.category ?? '',
		genreUrl: '',
		allowedRegions: micro?.availableCountries ?? [],
		isFamilyFriendly: micro?.isFamilySafe ?? false,
		isListed: !(micro?.isUnlisted ?? false),
		paid: micro?.isPaid ?? false,
	}
}

export function liveMetadata(
	player: PlayerResponse,
): Pick<
	VideoDocument,
	'liveNow' | 'startedAt' | 'isPostLiveDvr' | 'isUpcoming' | 'premiereTimestamp'
> {
	const details = player.videoDetails
	const status = player.playabilityStatus

	const scheduled =
		status?.liveStreamability?.liveStreamabilityRenderer?.offlineSlate
			?.liveStreamOfflineSlateRenderer?.scheduledStartTime

	const result: Pick<
		VideoDocument,
		'liveNow' | 'startedAt' | 'isPostLiveDvr' | 'isUpcoming' | 'premiereTimestamp'
	> = {
		liveNow:
			details?.isLive ??
			player.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow ??
			false,
		/* The player response has no start time; fetchVideoDocument fills it from the video info. */
		startedAt: null,
		isPostLiveDvr: details?.isPostLiveDvr ?? false,
		isUpcoming: details?.isUpcoming ?? status?.status === 'LIVE_STREAM_OFFLINE',
	}

	if (scheduled !== undefined) {
		result.premiereTimestamp = Number(scheduled)
	}

	return result
}

/*
 * The VISIONOS player response carries no microformat, so the publish date, category and live start
 * come from the video info the web watch page reads. A microformat value, when present, wins.
 */
function isoOrNull(ms: number | null): string | null {
	return ms !== null && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/*
 * That response also rounds the length to the nearest second, where the video info and every card
 * round it up. Only that one second is taken over: the info can be hours older than the document.
 */
function roundedUpLength(document: VideoDocument, info: VideoInfo): number {
	return info.duration === document.lengthSeconds + 1 ? info.duration : document.lengthSeconds
}

export function withVideoInfo(document: VideoDocument, info: VideoInfo | null): VideoDocument {
	if (info === null) {
		return document
	}

	const instant = isoOrNull(info.publishedAt)
	const published = info.publishedDayOnly ? (instant?.slice(0, 10) ?? null) : instant

	return {
		...document,
		lengthSeconds: roundedUpLength(document, info),
		publishDate:
			document.publishDate === '' && published !== null ? published : document.publishDate,
		genre: document.genre === '' ? (info.genre ?? '') : document.genre,
		startedAt: info.isLive ? isoOrNull(info.startedAt) : null,
	}
}

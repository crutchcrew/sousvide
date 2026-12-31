import type { VideoCardData } from '#/lib/video-card'
import { config } from '#/server/config'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { withDeArrowTitles } from '#/server/dearrow-titles'
import { getVideoState } from '#/server/library'
import { chatOf } from '#/server/live-chat'
import type { User } from '#/server/user'
import { nativeVideoCard } from '#/server/video-card.native'
import type { VideoDocument } from '#/server/video-document'
import type { RecommendedVideo } from '#/server/video-document-types'
import {
	signedAvatarUrl,
	signedLargeThumbnailUrl,
	signedMaxresThumbnailUrl,
	signedThumbnailUrl,
} from '#/server/video.native'
import { parseViewCount } from '#/server/youtube'

import type { WatchDocument, WatchPreferences, WatchVideo, WatchViewer } from '../api'
import { playerStoryboard, videoStoryboard } from './storyboard'
import { MISSED, type Deadlines } from './watch-budget'
import { required, type WatchSources } from './watch-sources'

/** How the document names images. */
export interface WatchImages {
	avatar: (url: string | null) => string | null
	thumbnail: (videoId: string, name: keyof WatchVideo['thumbnails']) => string
}

/** What every part of one watch document reads. */
export interface WatchContext {
	videoId: string
	viewer: User | null
	/** For the signed media and image URLs. `now` is unix seconds. */
	origin: string
	now: number
	images: WatchImages
	sources: WatchSources
}

/** Signed `/vi/` and `/ggpht/` URLs, as an API document carries them. */
export function signedImages(origin: string, now: number): WatchImages {
	const options = { origin, now }

	const thumbnails = {
		hqdefault: signedThumbnailUrl,
		hq720: signedLargeThumbnailUrl,
		maxresdefault: signedMaxresThumbnailUrl,
	}

	return {
		avatar: (url) => signedAvatarUrl(url, options),
		thumbnail: (videoId, name) => thumbnails[name](videoId, options),
	}
}

function liveState(document: VideoDocument): WatchVideo['live'] {
	if (!document.liveNow && !document.isUpcoming && !document.isPostLiveDvr) {
		return null
	}

	return {
		now: document.liveNow,
		upcoming: document.isUpcoming,
		postLiveDvr: document.isPostLiveDvr,
		startedAt: document.startedAt,
		scheduledAt:
			document.premiereTimestamp === undefined
				? null
				: new Date(document.premiereTimestamp * 1000).toISOString(),
	}
}

function storyboard(videoId: string, document: VideoDocument): WatchVideo['storyboard'] {
	const level = videoStoryboard(document)

	return level === null
		? null
		: { ...playerStoryboard(level), sheetUrl: `/player/${videoId}/storyboard/{sheet}` }
}

/** The video document, the video info and `/next` as the `video` part. Without the first two there is no document. */
export async function videoPart({ videoId, images, sources }: WatchContext): Promise<WatchVideo> {
	const [document, info, next] = await Promise.all([
		required(videoId, sources.document()),
		sources.info(),
		sources.next(),
	])

	/* What marks the video's own times has no place on a live stream. */
	const timed = !document.liveNow && document.lengthSeconds > 0

	return {
		title: document.title,
		description: document.description,
		descriptionHtml: document.descriptionHtml,
		lengthSeconds: document.lengthSeconds,
		keywords: document.keywords,
		genre: document.genre,
		musicTracks: document.musicTracks,
		published: document.publishDate === '' ? null : document.publishDate,
		type: info.type,
		live: liveState(document),
		chapters: timed ? next.chapters : [],
		aiLabel: next.aiLabel,
		chat: chatOf(videoId, { liveNow: document.liveNow, chat: next.chat }),
		license: info.license,
		familySafe: info.familySafe,
		captions: document.captionTracks.map(({ name, languageCode, kind }) => ({
			name,
			languageCode,
			kind,
		})),
		storyboard: storyboard(videoId, document),
		heatmap: timed ? next.heatmap : null,
		thumbnails: {
			hqdefault: images.thumbnail(videoId, 'hqdefault'),
			hq720: images.thumbnail(videoId, 'hq720'),
			maxresdefault: images.thumbnail(videoId, 'maxresdefault'),
		},
		playability: document.playability,
	}
}

/** The `viewer` part: null for an anonymous caller. `playlists` is the library's `playlistsContaining`. */
export async function viewerPart(
	{ videoId, viewer, sources }: WatchContext,
	playlists: (userId: string, videoId: string) => string[],
): Promise<WatchViewer | null> {
	if (viewer === null) {
		return null
	}

	const info = await sources.info()
	const state = getVideoState(viewer, videoId, info.channelId)

	return {
		rating: state.rating,
		progress: state.progress,
		resumeAt: state.resumeAt,
		subscribed: state.subscribed,
		playlists: playlists(viewer.id, videoId),
	}
}

/** A recommended row of the video document as the card every list uses. `/next` gives no type, so it is a video. */
function relatedCard(video: RecommendedVideo): VideoCardData {
	const published = video.published === null ? Number.NaN : Date.parse(video.published)

	return {
		id: video.videoId,
		title: video.title,
		type: 'video',
		duration: video.lengthSeconds > 0 ? video.lengthSeconds : null,
		views: parseViewCount(video.viewCountText),
		publishedAt: Number.isFinite(published) ? published : null,
		scheduledAt: null,
		startedAt: null,
		membersOnly: false,
		channel: {
			id: video.authorId === '' ? null : video.authorId,
			handle: null,
			displayName: video.author,
			avatarUrl: video.authorThumbnail === '' ? null : video.authorThumbnail,
		},
	}
}

/** Which recommendation a caller shows, by ID, when it shows only one. */
export type PickRelated = (related: VideoCardData[]) => string | undefined

/**
 * The `related` part: the video document's recommendations, with signed images. With `pick` it is only
 * the picked one, and its title gets what is left of the document's budget instead of a wait of its own.
 */
export async function relatedPart(
	{ origin, now, viewer, sources }: WatchContext,
	deadlines: Deadlines,
	pick?: PickRelated,
): Promise<NonNullable<WatchDocument['related']>> {
	const { recommended, nextMissing } = await sources.document()

	if (nextMissing) {
		throw new Error('YouTube recommendations could not be loaded')
	}

	const all = recommended.map((video) => relatedCard(video))
	const picked = pick?.(all)
	const shown = pick ? all.filter(({ id }) => id === picked) : all

	const titled = await (pick
		? deadlines.budgeted('related', withDeArrowTitles(viewer, shown, { budgetMs: null }))
		: withDeArrowTitles(viewer, shown))

	return (titled === MISSED ? shown : titled).map((card) => nativeVideoCard(card, { origin, now }))
}

/** The `preferences` part: the caller's player settings, or the instance defaults for an anonymous one. */
export function watchPreferences(
	viewer: Pick<User, 'preferences'> | null,
	instance: Pick<typeof config, 'youtubeDislikesEnabled' | 'sponsorblockUrl'> = config,
): WatchPreferences {
	const preferences = viewer?.preferences ?? DEFAULT_PREFERENCES

	return {
		autoplay: preferences.autoplay,
		seekStep: preferences.seekStep,
		keyboardShortcuts: preferences.keyboardShortcuts,
		speed: preferences.speed,
		captions: preferences.captions,
		quality: preferences.quality,
		cellularQuality: preferences.cellularQuality,
		minimumQuality: preferences.minimumQuality,
		/* Both are off when the instance turned the source off, so a client reads one flag. */
		showDislikes: preferences.showDislikes && instance.youtubeDislikesEnabled,
		sponsorblock: preferences.sponsorblock && instance.sponsorblockUrl !== '',
		sponsorblockSegmentsOnHover: preferences.sponsorblockSegmentsOnHover,
		sponsorblockCategories: preferences.sponsorblockCategories,
		watchHistory: preferences.watchHistory,
		savePlayerPosition: preferences.savePlayerPosition,
		playbackDiagnostics: preferences.playbackDiagnostics,
	}
}

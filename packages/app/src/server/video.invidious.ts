import { HttpError } from './http'
import type { videoContract } from './invidious/contracts/video'
import { dashManifestUrl, hlsMasterUrl } from './invidious/media-urls'
import { storyboardItems } from './invidious/storyboards'
import { authorThumbnails, videoThumbnails } from './invidious/urls'
import { adaptiveFormat, formatStream, type VideoUrlOptions } from './invidious/video-formats'
import type { VideoDocument } from './video-document-types'

/* Mirrors videos.cr VideoType and helpers/utils.cr recode_date. */
function videoType(doc: VideoDocument): typeof videoContract.infer.type {
	if (doc.liveNow) {
		return 'livestream'
	}

	if (doc.isUpcoming) {
		return 'scheduled'
	}

	return 'video'
}

function publishedAge(published: number, now: number): string {
	const span = now - published

	const units = [
		{ name: 'year', seconds: 365 * 86_400 },
		{ name: 'month', seconds: 30 * 86_400 },
		{ name: 'week', seconds: 7 * 86_400 },
		{ name: 'day', seconds: 86_400 },
		{ name: 'hour', seconds: 3600 },
		{ name: 'minute', seconds: 60 },
	]

	const unit = units.find((candidate) => span > candidate.seconds) ?? { name: 'second', seconds: 1 }
	const count = Math.trunc(span / unit.seconds)

	return `${count} ${unit.name}${count === 1 ? '' : 's'} ago`
}

/* The Invidious contract has no way to say "play through /player" or "refused", so SABR-only, DRM and refused videos stay a 500. */
export function requireDirectFormats(doc: VideoDocument): void {
	const direct =
		doc.playability.status === 'ok' &&
		(doc.isUpcoming || doc.adaptiveFormats.length > 0 || doc.formatStreams.length > 0)

	if (!direct) {
		throw new HttpError(500, 'UPSTREAM', 'No playable direct formats (SABR or DRM)')
	}
}

export function invidiousVideo(
	doc: VideoDocument,
	options: VideoUrlOptions,
): typeof videoContract.infer {
	const { origin, now } = options

	requireDirectFormats(doc)

	/* Signed URLs live at most 6 h; with no adaptive formats to bound them, that cap is the expiry. */
	const exp = Math.min(now + 21_600, ...doc.adaptiveFormats.map((format) => format.expire))
	const parsed = Date.parse(doc.publishDate)

	const published =
		doc.premiereTimestamp ?? (Number.isFinite(parsed) ? Math.floor(parsed / 1000) : now)

	const value: typeof videoContract.infer = {
		type: videoType(doc),
		videoId: doc.videoId,
		title: doc.title,
		videoThumbnails: videoThumbnails(origin, doc.videoId, now),
		storyboards: storyboardItems(doc, origin, now),
		description: doc.description,
		descriptionHtml: doc.descriptionHtml,
		published,
		publishedText: publishedAge(published, now),
		keywords: doc.keywords,
		viewCount: doc.views,
		likeCount: doc.likeCount,
		dislikeCount: 0,
		paid: doc.paid,
		premium: doc.premium,
		isFamilyFriendly: doc.isFamilyFriendly,
		allowedRegions: doc.allowedRegions,
		genre: doc.genre,
		genreUrl: doc.genreUrl,
		author: doc.author,
		authorId: doc.authorId,
		authorUrl: `/channel/${doc.authorId}`,
		authorVerified: doc.authorVerified,
		authorThumbnails: authorThumbnails(origin, doc.authorThumbnail, now),
		subCountText: doc.subCountText,
		lengthSeconds: doc.lengthSeconds,
		allowRatings: doc.allowRatings,
		rating: 0,
		isListed: doc.isListed,
		liveNow: doc.liveNow,
		isPostLiveDvr: doc.isPostLiveDvr,
		isUpcoming: doc.isUpcoming,
		dashUrl: dashManifestUrl(origin, doc.videoId, exp),
		adaptiveFormats: doc.adaptiveFormats.map((format) =>
			adaptiveFormat(format, { ...options, videoId: doc.videoId }),
		),
		formatStreams: doc.formatStreams.map((format) =>
			formatStream(format, { ...options, videoId: doc.videoId }),
		),
		captions: doc.captionTracks.map((track) => ({
			label: track.name,
			language_code: track.languageCode,
			url: `/api/v1/captions/${doc.videoId}?label=${encodeURIComponent(track.name)}`,
		})),
		recommendedVideos: doc.recommended.map(({ authorThumbnail, ...related }) => ({
			...related,
			publishedText:
				related.published === null ? '' : publishedAge(Date.parse(related.published) / 1000, now),
			videoThumbnails: videoThumbnails(origin, related.videoId, now),
			authorUrl: `/channel/${related.authorId}`,
			authorThumbnails: authorThumbnails(origin, authorThumbnail, now),
		})),
	}

	if (doc.premiereTimestamp !== undefined) {
		value.premiereTimestamp = doc.premiereTimestamp
	}

	if (doc.musicTracks.length > 0) {
		value.musicTracks = doc.musicTracks
	}

	if ((doc.liveNow || doc.isPostLiveDvr) && doc.hlsManifestUrl) {
		value.hlsUrl = hlsMasterUrl(origin, doc.videoId, doc.hlsManifestUrl, exp)
	}

	return value
}

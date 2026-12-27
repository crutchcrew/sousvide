export type PlayabilityStatus =
	| 'ok'
	| 'drm'
	| 'age_restricted'
	| 'login_required'
	| 'members_only'
	| 'region'
	| 'unplayable'

export interface RawText {
	simpleText?: string
	runs?: { text: string }[]
}

export interface RawFormat {
	itag: number
	url?: string
	mimeType: string
	bitrate?: number
	width?: number
	height?: number
	fps?: number
	quality?: string
	qualityLabel?: string
	contentLength?: string
	lastModified?: string
	projectionType?: string
	initRange?: { start: string; end: string }
	indexRange?: { start: string; end: string }
	targetDurationSec?: number
	maxDvrDurationSec?: number
	audioQuality?: string
	audioSampleRate?: string
	audioChannels?: number
	colorInfo?: { primaries?: string; transferCharacteristics?: string; matrixCoefficients?: string }
	captionTrack?: {
		displayName?: string
		vssId?: string
		languageCode?: string
		kind?: string
		id?: string
	}
	type?: string
}

export interface PlayerResponse {
	playabilityStatus?: {
		status?: string
		reason?: string
		/** Present on age-gated videos, whatever their status. */
		desktopLegacyAgeGateReason?: number
		errorScreen?: {
			playerErrorMessageRenderer?: { reason?: RawText }
			playerLegacyDesktopYpcOfferRenderer?: { offerId?: string }
		}
		liveStreamability?: {
			liveStreamabilityRenderer?: {
				offlineSlate?: { liveStreamOfflineSlateRenderer?: { scheduledStartTime?: string } }
			}
		}
	}
	videoDetails?: {
		videoId?: string
		title?: string
		author?: string
		channelId?: string
		shortDescription?: string
		lengthSeconds?: string
		viewCount?: string
		keywords?: string[]
		allowRatings?: boolean
		isLive?: boolean
		isLiveContent?: boolean
		isPostLiveDvr?: boolean
		isUpcoming?: boolean
		isUnpluggedCorpus?: boolean
	}
	streamingData?: {
		adaptiveFormats?: RawFormat[]
		formats?: RawFormat[]
		hlsManifestUrl?: string
		drmParams?: string
		licenseInfos?: object[]
	}
	microformat?: {
		playerMicroformatRenderer?: {
			publishDate?: string
			uploadDate?: string
			category?: string
			availableCountries?: string[]
			isFamilySafe?: boolean
			isUnlisted?: boolean
			isPaid?: boolean
			liveBroadcastDetails?: { startTimestamp?: string; isLiveNow?: boolean }
		}
	}
	captions?: {
		playerCaptionsTracklistRenderer?: {
			captionTracks?: { baseUrl: string; name: RawText; languageCode: string; kind?: string }[]
		}
	}
	storyboards?: {
		playerStoryboardSpecRenderer?: { spec: string }
		playerLiveStoryboardSpecRenderer?: { spec: string }
	}
}

export interface DocumentFormat extends RawFormat {
	url: string
	host: string
	id: string
	sig: string
	expire: number
}

export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject

export interface JsonObject {
	[key: string]: JsonValue | undefined
}

export interface RecommendedVideo {
	videoId: string
	title: string
	author: string
	authorId: string
	authorVerified: boolean
	authorThumbnail: string
	lengthSeconds: number
	viewCountText: string
	published: string | null
	publishedText: string
}

export interface VideoDocument {
	/** True when /next failed, so empty extras mean "unknown", not "none". */
	nextMissing: boolean
	videoId: string
	title: string
	description: string
	descriptionHtml: string
	lengthSeconds: number
	views: number
	likeCount: number
	publishDate: string
	keywords: string[]
	genre: string
	genreUrl: string
	allowedRegions: string[]
	isFamilyFriendly: boolean
	author: string
	authorId: string
	authorVerified: boolean
	authorThumbnail: string
	subCountText: string
	allowRatings: boolean
	isListed: boolean
	liveNow: boolean
	/** ISO time a live stream went live; null for everything else. */
	startedAt: string | null
	isPostLiveDvr: boolean
	isUpcoming: boolean
	premiereTimestamp?: number
	paid: boolean
	premium: boolean
	/**
	 * The player's verdict. `ok` is the one check for "play it": the formats may still be empty (SABR-only),
	 * and the client then plays the watch document's `playback`. Every other status comes with empty
	 * format arrays; `reason` is YouTube's wording for it.
	 */
	playability: { status: PlayabilityStatus; reason: string | null }
	adaptiveFormats: DocumentFormat[]
	formatStreams: DocumentFormat[]
	/**
	 * The ANDROID itag 18 MP4 of a playable video, kept when `formatStreams` is emptied for a
	 * SABR-only one: the watch document offers it as `playback.progressive`. Null without one.
	 */
	progressive: DocumentFormat | null
	captionTracks: { baseUrl: string; name: string; languageCode: string; kind: string }[]
	storyboardSpec: string
	liveStoryboardSpec: string
	hlsManifestUrl: string
	musicTracks: { song: string; artist: string; album: string; license: string }[]
	recommended: RecommendedVideo[]
	player: PlayerResponse
}

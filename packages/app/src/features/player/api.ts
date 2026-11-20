import type { SabrFormat } from 'googlevideo/shared-types'

import type { Chapter } from '#/lib/chapters'
import type { Rating } from '#/lib/rating'
import type { SponsorBlockSegment } from '#/lib/sponsorblock'
import type { VideoCardData } from '#/lib/video-card'
import type { VideoType } from '#/lib/video-type'
import type { Preferences } from '#/server/db/schema/users'
import type { VideoDocument } from '#/server/video-document-types'

import type { PlayerStoryboard } from './shared/storyboard'

/** How the media reaches the player. Live is never SABR. */
export type Protocol = 'dash' | 'sabr' | 'hls'

/** IOS VP9 video levels added above the live DASH manifest's H.264 ladder. */
export interface LiveVp9Format {
	itag: number
	width: number
	height: number
	fps: number
	bandwidth: number
	codecs: string
}

/** The `playback` part of the watch document: everything a player needs to start playback. */
export interface Playback {
	videoId: string
	/** Which path resolved it; the engine configures Shaka per mode. */
	mode: 'direct' | 'sabr' | 'live' | 'post-live'
	/** The protocol in use, and every one this video can be played over (the viewer may switch). */
	protocol: Protocol
	sources: Protocol[]
	/** Direct/SABR: an MPD built by `toDash` on the server. Live/post-live: the upstream manifest URL,
	 *  refreshed by Shaka. Media URLs are left as-is; the engine routes them through /player/proxy. */
	manifest: { kind: 'mpd'; mpd: string } | { kind: 'url'; url: string; format: 'dash' | 'hls' }
	/** From the formats: the trimmed player response has no length. Null for live. */
	durationSecs: number | null
	/**
	 * Live and post-live DASH: the segment length, and for a live stream how far back the timeline
	 * is extended (live-dvr.ts, client side). Null when the stream has only HLS.
	 */
	live: {
		segmentSecs: number
		dvrWindowSecs: number | null
		/** Extra live DASH video levels; empty for post-live or when IOS has none. */
		vp9: LiveVp9Format[]
	} | null
	/** Widevine: `/player/<id>/license?drm=<drmParams>`. */
	drm: { licenseUrl: string } | null
	/** The proxied HLS master the AirPlay receiver fetches (`/player/<id>/airplay/…`); null when VISIONOS has no HLS (SABR, DRM). */
	airplay: { url: string } | null
	sabr: SabrSession | null
	/** Bound to the video; SABR must keep this token for the whole session. Cold-start if minting failed. */
	poToken: string | null
	/** Whether this session started with a minted token; false for cold-start tokens and tokenless paths. */
	poTokenMinted: boolean
	/**
	 * The signed progressive MP4 (itag 18), the last resort of a client whose engine can't play
	 * `protocol`. Null when YouTube lists none. It needs `Range` requests, and YouTube refuses it for
	 * some videos: see the API reference.
	 */
	progressive: { url: string; mimeType: string; width: number; height: number } | null
}

/** What the server resolves; the watch document adds `progressive` from the video document. */
export type ResolvedPlayback = Omit<Playback, 'progressive'>

export interface SabrSession {
	streamingUrl: string
	/** Base64 `video_playback_ustreamer_config`. */
	ustreamerConfig: string
	formats: SabrFormat[]
	clientInfo: { osName: string; osVersion: string; clientName: number; clientVersion: string }
}

/** `POST /player/<id>/sabr` with `{ reloadPlaybackContext: string }` (base64). */
export type SabrReload = Pick<SabrSession, 'streamingUrl' | 'ustreamerConfig'>

/** Error body for 4xx/5xx: `unplayable` carries YouTube's reason (404 private/removed, 451 region). */
export interface PlaybackError {
	error: 'invalid' | 'unauthenticated' | 'rate-limited' | 'unplayable' | 'blocked' | 'upstream'
	reason?: string
}

/** The parts of the watch document, as `?parts=` names them. A request without `parts` gets them all. */
export const WATCH_PARTS = [
	'video',
	'channel',
	'counts',
	'viewer',
	'preferences',
	'playback',
	'ticket',
	'segments',
	'related',
	'comments',
] as const

export type WatchPart = (typeof WATCH_PARTS)[number]

/** Why a part is null. `message` is for the viewer; for `UNPLAYABLE` and `UPCOMING` it is YouTube's wording. */
export interface WatchPartError {
	code: 'UNPLAYABLE' | 'UPCOMING' | 'TICKET_REQUIRED' | 'RATE_LIMITED' | 'BLOCKED' | 'UPSTREAM'
	message: string
}

export interface WatchVideo {
	title: string
	description: string
	descriptionHtml: string
	lengthSeconds: number
	keywords: string[]
	genre: string
	musicTracks: VideoDocument['musicTracks']
	/** ISO 8601; null when YouTube gave no date. */
	published: string | null
	type: VideoType
	/** Null for a plain video. The times are ISO 8601. */
	live: {
		now: boolean
		upcoming: boolean
		postLiveDvr: boolean
		startedAt: string | null
		scheduledAt: string | null
	} | null
	/** Ascending; empty for a live stream or a video without usable chapters. */
	chapters: Chapter[]
	aiLabel: boolean
	license: string | null
	familySafe: boolean | null
	captions: { name: string; languageCode: string; kind: string }[]
	/** The frames the seek bar previews. `sheetUrl` is a template: fill `{sheet}` with a sheet index. */
	storyboard: (PlayerStoryboard & { sheetUrl: string }) | null
	thumbnails: { hqdefault: string; hq720: string; maxresdefault: string }
	/** Whether the video can play at all; `reason` is YouTube's wording. */
	playability: VideoDocument['playability']
}

export interface WatchChannel {
	id: string
	/** Without the leading "@"; null when the channel has none. */
	handle: string | null
	name: string
	avatarUrl: string | null
	/** Approximate; null when hidden or unknown. */
	subscribers: number | null
	verified: boolean
}

export interface WatchCounts {
	views: number | null
	likes: number | null
	/** From Return YouTube Dislike; null when it is off, unknown, or still listed in `pending`. */
	dislikes: number | null
	/** Null when the video isn't live. While `counts` is in `pending`, null says nothing yet. */
	liveViewers: number | null
	/** The current title, which a streamer may change mid-stream; null only when unknown. */
	liveTitle: string | null
}

export interface WatchViewer {
	rating: Rating
	/** The resume position in seconds; null without one or when positions aren't saved. */
	progress: number | null
	subscribed: boolean
	/** The caller's playlists that hold the video, as `GET /api/playlists` names them (`WL`, `LL`, `HL` or an id). */
	playlists: string[]
}

/** The player settings of the caller, or the instance defaults for an anonymous one. */
export type WatchPreferences = Pick<
	Preferences,
	| 'autoplay'
	| 'seekStep'
	| 'speed'
	| 'captions'
	| 'quality'
	| 'cellularQuality'
	| 'minimumQuality'
	| 'showDislikes'
	| 'sponsorblock'
	| 'sponsorblockSegmentsOnHover'
	| 'sponsorblockCategories'
>

/**
 * `GET /api/watch/<id>`: everything the watch screen and the player need. A part is present when
 * it was asked for. It is null when it failed (see `errors`), when it missed the time budget (see
 * `pending`; ask again), or when the part itself says so: `viewer` and `ticket` for a caller who
 * has none, `segments` with SponsorBlock off. `Teaser` is the comments feature's summary.
 */
export interface WatchDocument<Teaser = unknown> {
	id: string
	video?: WatchVideo
	channel?: WatchChannel | null
	counts?: WatchCounts | null
	viewer?: WatchViewer | null
	preferences?: WatchPreferences
	playback?: Playback | null
	/** Public mode, anonymous: the ticket the `/player/*` routes and `?parts=playback` require. */
	ticket?: string | null
	segments?: SponsorBlockSegment[] | null
	related?: (VideoCardData & { thumbnailUrl: string; thumbnailLargeUrl: string })[] | null
	comments?: Teaser | null
	/** Parts whose slow lookups were not in when the document was ready. They keep loading: ask again. */
	pending: WatchPart[]
	errors: Partial<Record<WatchPart, WatchPartError>>
}

/** `PATCH /api/watch/<id>`: every field is optional, and all of them apply in one transaction. */
export interface WatchPatch {
	rating?: Rating
	/** `true` records the watch and moves the video to the top of the history. */
	played?: true
	/** The resume position in seconds. */
	progress?: number
	/** `true` marks the video watched. */
	watched?: true
}

/** The answer to a `PATCH`: the viewer's state, and the fields a preference kept from being written. */
export interface WatchPatchResult {
	viewer: WatchViewer
	skipped: (keyof WatchPatch)[]
}

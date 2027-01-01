import type { Chapter } from '@sousvide/player/chapters'
import type { PlayerHeatmap } from '@sousvide/player/heatmap'
import type { Playback } from '@sousvide/player/playback'
import type { PlayerStoryboard } from '@sousvide/player/storyboard'

import type { Rating } from '#/lib/rating'
import type { SponsorBlockSegment } from '#/lib/sponsorblock'
import type { VideoCardData } from '#/lib/video-card'
import type { VideoType } from '#/lib/video-type'
import type { Preferences } from '#/server/db/schema/users'
import type { VideoDocument } from '#/server/video-document-types'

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
	'dearrow',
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
	/** The chat of a stream in progress, or the replay of a past one's; null without either. `cursor` is its first page's. */
	chat: { isReplay: boolean; cursor: string } | null
	license: string | null
	familySafe: boolean | null
	captions: { name: string; languageCode: string; kind: string }[]
	/** The frames the seek bar previews. `sheetUrl` is a template: fill `{sheet}` with a sheet index. */
	storyboard: (PlayerStoryboard & { sheetUrl: string }) | null
	/** YouTube's "Most replayed" graph; null for a live stream or a video without one. */
	heatmap: PlayerHeatmap | null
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
	/** The saved position in seconds; null without one or when positions aren't saved. */
	progress: number | null
	/** Where to start the video, in seconds; null for its beginning, also once it was watched to the end. */
	resumeAt: number | null
	subscribed: boolean
	/** The caller's playlists that hold the video, as `GET /api/playlists` names them (`WL`, `LL`, `HL` or an id). */
	playlists: string[]
}

/** The player settings of the caller, or the instance defaults for an anonymous one. */
export type WatchPreferences = Pick<
	Preferences,
	| 'autoplay'
	| 'seekStep'
	| 'keyboardShortcuts'
	| 'speed'
	| 'captions'
	| 'quality'
	| 'cellularQuality'
	| 'minimumQuality'
	| 'showDislikes'
	| 'sponsorblock'
	| 'sponsorblockSegmentsOnHover'
	| 'sponsorblockCategories'
	| 'watchHistory'
	| 'savePlayerPosition'
	| 'playbackDiagnostics'
>

/**
 * `GET /api/watch/<id>`: everything the watch screen and the player need. A part is present when
 * it was asked for. It is null when it failed (see `errors`), when it missed the time budget (see
 * `pending`; ask again), or when the part itself says so: `viewer` and `ticket` for a caller who
 * has none, `segments` with SponsorBlock off, `dearrow` without a voted title. `Teaser` is the comments feature's summary.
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
	/** The title DeArrow users voted for; null when there is none or the viewer or the instance turned titles off. */
	dearrow?: { title: string } | null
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
	/** The viewer's position in seconds. */
	progress?: number
	/** `true` marks the video watched. */
	watched?: true
}

/** The answer to a `PATCH`: the viewer's state, and the fields a preference kept from being written. */
export interface WatchPatchResult {
	viewer: WatchViewer
	skipped: (keyof WatchPatch)[]
}

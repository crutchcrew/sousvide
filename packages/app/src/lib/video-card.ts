import type { VideoType } from '#/lib/video-type'

export interface VideoCardData {
	id: string
	title: string
	type: VideoType
	/** Seconds; null for shorts (no badge) and ongoing live streams. */
	duration: number | null
	/** Account watch position in seconds, hydrated after shared data caches. */
	progress?: number | null
	/** The total view count, for a live stream too: the count since it started, not who is watching. */
	views: number
	/** People watching a live stream now, rounded as YouTube rounds it. Only the Live now list sets it; null when YouTube gave none. */
	liveViewers?: number | null
	/** Epoch ms. Null when only a relative age string is available (fromLockupVideo). */
	publishedAt: number | null
	/** Epoch ms start of an upcoming premiere or stream; null otherwise. */
	scheduledAt: number | null
	/** Epoch ms when a live stream started; null for VODs and offline/upcoming streams. */
	startedAt: number | null
	membersOnly: boolean
	channel: {
		id: string | null
		/** YouTube @handle without the leading "@"; null when the channel has none. */
		handle: string | null
		displayName: string
		avatarUrl: string | null
	}
}

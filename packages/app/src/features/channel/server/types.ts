import type { VideoCardData } from '#/lib/video-card'
import type { ChannelInfo } from '#/server/channel'

/** A single external link from a channel's About page. */
export interface ChannelLink {
	title: string
	/** Fully-qualified http(s) URL, already unwrapped from YouTube's redirect wrapper. */
	url: string
}

/** Channel About data fetched once and cached with the profile. Null when the About request failed. */
export interface ChannelAbout {
	description: string
	links: ChannelLink[]
	canonicalUrl: string | null
	country: string | null
	/** Raw joined-date string from YouTube (e.g. "Dec 16, 2021"). */
	joined: string | null
	/** Raw view-count string from YouTube (e.g. "1,185,458 views"). */
	views: string | null
}

export interface ChannelProfile extends ChannelInfo {
	verified?: boolean
	tags?: string[]
	hasCourses?: boolean
	isFamilyFriendly?: boolean
	allowedRegions?: string[]
	/** Largest banner image URL (Google host, not yet proxied); null when the channel has none. */
	bannerUrl: string | null
	description: string
	/** Approximate: YouTube only exposes a rounded figure such as "21.3M subscribers". Null when hidden. */
	subscribers: number | null
	videos: number | null
	hasVideos: boolean
	/** Was `hasLive`; renamed to match the path-based tab name. */
	hasStreams: boolean
	hasShorts: boolean
	hasPlaylists: boolean
	hasPodcasts: boolean
	hasReleases: boolean
	hasShows: boolean
	/** YouTube "Community" tab. */
	hasPosts: boolean
	hasSearch: boolean
	/** About data; null when the About request failed. */
	about: ChannelAbout | null
}

export interface ChannelPlaylist {
	id: string
	title: string
	thumbnailUrl: string | null
	videoCount: string
}

export type ChannelTab =
	| 'videos'
	| 'streams'
	| 'shorts'
	| 'playlists'
	| 'podcasts'
	| 'releases'
	| 'shows'
	| 'courses'
	| 'posts'
	| 'search'

export interface ChannelTabData {
	videos: VideoCardData[]
	playlists: ChannelPlaylist[]
}

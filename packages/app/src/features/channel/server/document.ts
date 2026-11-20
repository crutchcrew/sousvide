import { getChannelUploads, type Upload } from '#/server/channel'
import { decodeDate } from '#/server/invidious/decode-date'
import { parseViewCount } from '#/server/youtube'

import { avatarImages, bannerImages, type ChannelImage } from './images'
import { getChannelProfile } from './profile'
import type { ChannelProfile } from './types'

export interface ChannelDocument extends ChannelProfile {
	authorBanners: ChannelImage[]
	authorThumbnails: ChannelImage[]
	verified: boolean
	tags: string[]
	joined: number
	totalViews: number
	isFamilyFriendly: boolean
	allowedRegions: string[]
	latestVideos: Upload[]
	relatedChannels: never[]
	/** The tabs the channel has, each named as its path under `/api/channels/:id/`. */
	tabs: string[]
}

export async function getChannelDocument(id: string): Promise<ChannelDocument> {
	const [profile, latestVideos] = await Promise.all([getChannelProfile(id), getChannelUploads(id)])

	const tabs = [
		['videos', profile.hasVideos],
		['shorts', profile.hasShorts],
		['streams', profile.hasStreams],
		['playlists', profile.hasPlaylists],
		['podcasts', profile.hasPodcasts],
		['releases', profile.hasReleases],
		['courses', profile.hasCourses ?? false],
		['posts', profile.hasPosts],
	] as const

	return {
		...profile,
		authorBanners: bannerImages(profile.bannerUrl),
		authorThumbnails: avatarImages(profile.avatarUrl),
		verified: profile.verified ?? false,
		tags: profile.tags ?? [],
		joined: decodeDate((profile.about?.joined ?? '').replace(/^Joined /u, '')),
		totalViews: parseViewCount(profile.about?.views ?? ''),
		isFamilyFriendly: profile.isFamilyFriendly ?? true,
		allowedRegions: profile.allowedRegions ?? [],
		latestVideos,
		relatedChannels: [],
		tabs: tabs.flatMap(([tab, available]) => (available ? [tab] : [])),
	}
}

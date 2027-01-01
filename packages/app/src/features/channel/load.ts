import { channelPath } from '#/lib/channel-path'
import { isChannelId } from '#/server/youtube'

import {
	getChannelProfile,
	getChannelTabData,
	resolveChannelUrl,
	resolveHandle,
	searchChannel,
	type ChannelProfile,
	type ChannelSearchPage,
	type ChannelTab,
	type ChannelTabData,
} from './server'

interface ChannelNotFound {
	statusCode: 404
}

interface ChannelUnavailable {
	statusCode: 502
}

/**
 * Channel header loader for the `@[handle]` and `channel/[id]` routes: resolves the handle or
 * checks the `UC…` id, then fetches the profile. Returns `statusCode` so the page can respond
 * before any tab is loaded.
 */
export async function loadChannel(
	channel: { handle: string } | { id: string },
): Promise<ChannelProfile | ChannelNotFound | ChannelUnavailable> {
	if ('id' in channel && !isChannelId(channel.id)) {
		return { statusCode: 404 }
	}

	try {
		const channelId =
			'id' in channel ? await resolveChannelUrl(channel.id) : await resolveHandle(channel.handle)

		if (channelId === null) {
			return { statusCode: 404 }
		}

		return await getChannelProfile(channelId)
	} catch {
		return { statusCode: 502 }
	}
}

/** Tab loader: 404 when the channel doesn't expose `tab`, otherwise its first page of data. */
export async function loadChannelTab(
	profile: ChannelProfile,
	tab: ChannelTab,
): Promise<ChannelTabData | ChannelNotFound | ChannelUnavailable> {
	if (!channelHasTab(profile, tab)) {
		return { statusCode: 404 }
	}

	try {
		return await getChannelTabData(profile.id, tab)
	} catch {
		return { statusCode: 502 }
	}
}

/** Maps a tab id to its `@handle/<path>` or `channel/<id>/<path>` segment (no leading slash). */
const TAB_PATH: Record<ChannelTab, string> = {
	videos: 'videos',
	streams: 'streams',
	shorts: 'shorts',
	playlists: 'playlists',
	podcasts: 'podcasts',
	releases: 'releases',
	shows: 'shows',
	courses: 'courses',
	posts: 'posts',
	search: 'search',
}

/** Narrows a channel `<path>` segment to a known tab. */
export function isChannelTab(value: string | undefined): value is ChannelTab {
	return value !== undefined && Object.hasOwn(TAB_PATH, value)
}

/** Returns the canonical path for a channel tab, e.g. `/@Samifyingplus/streams`. */
export function tabPath(channel: { id: string; handle: string | null }, tab: ChannelTab): string {
	const base = channelPath(channel)

	return tab === 'videos' ? base : `${base}/${TAB_PATH[tab]}`
}

/** Where the page after `cursor` of a channel search is, whole and as a fragment; null without one. */
export function searchMoreUrls(
	channel: { id: string; handle: string | null },
	query: string,
	cursor: string | null,
): { href: string; partial: string } | null {
	if (cursor === null) {
		return null
	}

	const params = new URLSearchParams({ q: query, cursor })

	return {
		href: `${tabPath(channel, 'search')}?${params}`,
		partial: `/partials/channel-search?id=${channel.id}&${params}`,
	}
}

/** Whether the channel exposes `tab`. */
export function channelHasTab(profile: ChannelProfile, tab: ChannelTab): boolean {
	switch (tab) {
		case 'videos': {
			return profile.hasVideos
		}

		case 'streams': {
			return profile.hasStreams
		}

		case 'shorts': {
			return profile.hasShorts
		}

		case 'playlists': {
			return profile.hasPlaylists
		}

		case 'podcasts': {
			return profile.hasPodcasts
		}

		case 'releases': {
			return profile.hasReleases
		}

		case 'shows': {
			return profile.hasShows
		}

		case 'courses': {
			return profile.hasCourses === true
		}

		case 'posts': {
			return profile.hasPosts
		}

		case 'search': {
			return profile.hasSearch
		}

		default: {
			throw new Error(`Unexpected channel tab: ${tab satisfies never}`)
		}
	}
}

/** Tabs ordered as they appear in the nav bar; search has its own field there. */
const NAV_TABS = [
	'videos',
	'streams',
	'shorts',
	'playlists',
	'podcasts',
	'releases',
	'shows',
	'courses',
	'posts',
] as const satisfies ChannelTab[]

/** The tabs the nav bar shows for the channel, in order. */
export function channelNavTabs(profile: ChannelProfile): (typeof NAV_TABS)[number][] {
	return NAV_TABS.filter((tab) => channelHasTab(profile, tab))
}

/**
 * The tab to show when `tab` is asked for: itself when the channel has it, otherwise the first one
 * in the nav bar. `tab` again when the channel has no tabs at all.
 */
export function closestTab(profile: ChannelProfile, tab: ChannelTab): ChannelTab {
	return channelHasTab(profile, tab) ? tab : (channelNavTabs(profile)[0] ?? tab)
}

/** Channel search loader: `null` when the search failed upstream. */
export async function loadChannelSearch(
	profile: ChannelProfile,
	query: string,
	cursor?: string,
): Promise<ChannelSearchPage | null> {
	try {
		return await searchChannel(profile.id, query, cursor)
	} catch {
		return null
	}
}

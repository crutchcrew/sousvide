import { type } from 'arktype'
import { YT, YTNodes, type Helpers } from 'youtubei.js'

import { cached } from '#/server/cache'
import {
	browse,
	getChannelInfo,
	getChannelPage,
	getChannelsInfo,
	handleFromMetadata,
	type ChannelInfo,
} from '#/server/channel'
import { HttpError } from '#/server/http'
import type { SearchItem } from '#/server/invidious/search-types'
import { youtube } from '#/server/youtube'

import { channelTabItem } from './tab-items'

export type ApiChannelTab =
	| 'videos'
	| 'shorts'
	| 'streams'
	| 'playlists'
	| 'releases'
	| 'podcasts'
	| 'shows'
	| 'courses'

export interface ChannelTabPage {
	items: SearchItem[]
	continuation: string | null
}

export interface ChannelTabOptions {
	continuation?: string
	sortBy?: 'newest' | 'popular' | 'oldest'
}

type ChannelPage = Awaited<ReturnType<typeof getChannelPage>>

function extractToken(memo: Helpers.Memo, header?: Helpers.Memo): string | null {
	const headerItems: readonly YTNodes.ContinuationItem[] =
		header?.getType(YTNodes.ContinuationItem) ?? []

	const item = memo.getType(YTNodes.ContinuationItem).find((entry) => !headerItems.includes(entry))
	// oxlint-disable-next-line typescript/no-unsafe-member-access -- youtubei.js exposes untyped endpoint payloads; ArkType validates the token here.
	const result = type('string')(item?.endpoint.payload.token)

	return result instanceof type.errors ? null : result
}

function parseFeed(
	feed: Pick<ChannelPage, 'videos' | 'playlists' | 'memo' | 'page'>,
	tab: ApiChannelTab,
	owner: ChannelInfo,
): ChannelTabPage {
	const nodes = ['playlists', 'releases', 'podcasts', 'shows', 'courses'].includes(tab)
		? feed.playlists
		: feed.videos

	return {
		items: nodes.flatMap((node) => channelTabItem(node, tab === 'streams', owner)),
		continuation: extractToken(feed.memo, feed.page.header_memo),
	}
}

export async function fetchChannelTab(
	id: string,
	tab: ApiChannelTab,
	options: { sortBy?: ChannelTabOptions['sortBy']; page?: ChannelPage } = {},
): Promise<ChannelTabPage> {
	const page = options.page ?? (await getChannelPage(id))
	const { sortBy } = options

	const loaders = {
		videos: [page.has_videos, 'getVideos'],
		shorts: [page.has_shorts, 'getShorts'],
		streams: [page.has_live_streams, 'getLiveStreams'],
		playlists: [page.has_playlists, 'getPlaylists'],
		releases: [page.has_releases, 'getReleases'],
		podcasts: [page.has_podcasts, 'getPodcasts'],
		shows: [page.has_shows, 'getShows'],
		courses: [page.has_courses, 'getCourses'],
	} as const

	const [available, load] = loaders[tab]

	if (!available) {
		throw new HttpError(404, 'NOT_FOUND', `This channel does not have a ${tab} tab`)
	}

	const owner = {
		id,
		displayName: page.metadata.title ?? '',
		handle: handleFromMetadata(page.metadata),
		avatarUrl: page.metadata.avatar?.[0]?.url ?? null,
	}

	const feed = await browse(async () => {
		const result = await page[load]()

		return result
	})

	if (
		sortBy !== undefined &&
		sortBy !== 'newest' &&
		['videos', 'shorts', 'streams'].includes(tab)
	) {
		const sorted = await browse(async () => {
			const result = await feed.applyFilter(sortBy === 'popular' ? 'Popular' : 'Oldest')

			return result
		})

		return parseFeed(sorted, tab, owner)
	}

	return parseFeed(feed, tab, owner)
}

export async function getChannelTab(
	id: string,
	tab: ApiChannelTab,
	options: ChannelTabOptions = {},
): Promise<ChannelTabPage> {
	if (options.continuation !== undefined) {
		const client = await youtube()

		const response = await browse(async () => {
			const result = await client.actions.execute('/browse', {
				continuation: options.continuation,
				parse: true,
			})

			return result
		})

		const known = await getChannelsInfo([id], { fetch: false })

		/* A channel first seen through this tab has no row yet; its info reuses the channel page the
		   first request just cached, so playlist bylines linked by handle still find their owner. */
		const owner =
			known.get(id) ??
			(await getChannelInfo(id).catch(() => ({
				id,
				displayName: '',
				handle: null,
				avatarUrl: null,
			})))

		return parseFeed(new YT.ChannelListContinuation(client.actions, response, true), tab, owner)
	}

	return cached(`channel:api-tab:${id}:${tab}:${options.sortBy ?? 'newest'}`, 900_000, async () => {
		const result = await fetchChannelTab(id, tab, options)

		return result
	})
}

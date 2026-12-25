import { YT, YTNodes, type Helpers } from 'youtubei.js'

import { cached, recordYoutubeRequest } from '#/server/cache'
import type { SearchItem } from '#/server/invidious/search-types'
import { guard } from '#/server/upstream'
import { fromLockupVideo, parseVideoRenderer } from '#/server/video-card'
import {
	parseLockup,
	parseViewCount,
	withTimeout,
	youtube,
	YOUTUBE_SEARCH_TIMEOUT_MS,
} from '#/server/youtube'
import { retrySearchOnNewAddress } from '#/server/youtube-proxy-retry'

import { parseSearchChannel } from './channel'
import { searchVideoExtras } from './extras'
import { isFirstSearchPage } from './filters'
import { parseGridVideo } from './grid-video'
import { orderedPlaylist } from './ordered-playlist'

export function parseOrderedItem(node: Helpers.YTNode): SearchItem[] {
	if (node instanceof YTNodes.Channel) {
		const item = parseSearchChannel(node)

		return item
			? [
					{
						kind: 'channel',
						item: {
							...item,
							verified: node.author.is_verified === true || node.author.is_verified_artist === true,
						},
					},
				]
			: []
	}

	if (node instanceof YTNodes.Video) {
		const item = parseVideoRenderer(node)

		return item ? [{ kind: 'video', item: { ...item, ...searchVideoExtras(node) } }] : []
	}

	if (node instanceof YTNodes.GridVideo) {
		const item = parseGridVideo(node)

		return item ? [{ kind: 'video', item: { ...item, ...searchVideoExtras(node) } }] : []
	}

	if (
		node instanceof YTNodes.Playlist ||
		(node instanceof YTNodes.LockupView && node.content_type === 'PLAYLIST')
	) {
		const playlist = orderedPlaylist(node)

		return playlist ? [{ kind: 'playlist', item: playlist }] : []
	}

	if (node instanceof YTNodes.LockupView || node instanceof YTNodes.ShortsLockupView) {
		const video = parseLockup(node)

		return video
			? [
					{
						kind: video.type === 'short' ? 'shorts' : 'video',
						item: { ...fromLockupVideo(video), ...searchVideoExtras(node) },
					},
				]
			: []
	}

	if (node instanceof YTNodes.HashtagTile) {
		return [
			{
				kind: 'hashtag',
				item: {
					title: node.hashtag.text ?? '',
					url: node.endpoint.metadata.url ?? '',
					videoCount: parseViewCount(node.hashtag_video_count.text),
					channelCount: parseViewCount(node.hashtag_channel_count.text),
				},
			},
		]
	}

	return parseContainer(node)
}

function parseContainer(node: Helpers.YTNode): SearchItem[] {
	if (
		node instanceof YTNodes.GridShelfView ||
		node instanceof YTNodes.ItemSection ||
		node instanceof YTNodes.Shelf ||
		node instanceof YTNodes.HorizontalList
	) {
		if ('contents' in node) {
			return node.contents.flatMap(parseOrderedItem)
		}

		if (node.content instanceof YTNodes.HorizontalList) {
			return node.content.contents.flatMap(parseOrderedItem)
		}
	}

	return []
}

/**
 * One page of ordered results. `hasMore` is YouTube's own answer: the response carried a
 * continuation after its results, so the next page offset has something to show.
 */
export interface SearchItemsPage {
	items: SearchItem[]
	hasMore: boolean
}

// oxlint-disable-next-line typescript/promise-function-async -- Forward the selected cache or request promise.
export function searchItemsPage(args: { query: string; sp: string }): Promise<SearchItemsPage> {
	async function load(): Promise<SearchItemsPage> {
		const client = await youtube()

		// oxlint-disable-next-line typescript/promise-function-async -- The circuit owns this promise.
		const response = await guard('innertube-browse', () => {
			recordYoutubeRequest()

			return withTimeout(
				client.actions.execute('/search', { query: args.query, params: args.sp, parse: true }),
				YOUTUBE_SEARCH_TIMEOUT_MS,
			)
		})

		const search = new YT.Search(client.actions, response, true)
		const items = search.results.flatMap(parseOrderedItem)

		return { items, hasMore: items.length > 0 && search.has_continuation }
	}

	// oxlint-disable-next-line typescript/promise-function-async -- Forward the retry's promise.
	function loadOnGoodAddress(): Promise<SearchItemsPage> {
		return retrySearchOnNewAddress(load)
	}

	return isFirstSearchPage(args.sp)
		? cached(
				`search-items-page:${JSON.stringify([args.query, args.sp])}`,
				300_000,
				loadOnGoodAddress,
			)
		: loadOnGoodAddress()
}

/** The items alone, for the Invidious search, which pages by number and has no end marker. */
export async function searchItems(args: { query: string; sp: string }): Promise<SearchItem[]> {
	const page = await searchItemsPage(args)

	return page.items
}

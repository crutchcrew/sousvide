import { withoutAislistChannels, type AislistOptions } from '#/server/aislist'
import { cached } from '#/server/cache'
import { browse } from '#/server/channel'
import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import type { SearchItem } from '#/server/invidious/search-types'
import { youtube } from '#/server/youtube'

import { collectFeedItems, responseNodes, uniqueVideos } from './feed-items'

export type TrendingType = 'default' | 'gaming' | 'livestreams'

const TRENDING_TTL_MS = 1_800_000

/* Src/invidious/trending.cr at UPSTREAM.sha: YouTube removed the aggregated page, so the default is livestreams. */
const PAGES = {
	gaming: { browseId: 'UCOpNcN46UbXVtpKMrmU4Abg', params: 'Egh0cmVuZGluZw%3D%3D' },
	livestreams: { browseId: 'UC4R8DWoMoI7CAwX8_LjQHig', params: 'EgdsaXZldGFikgEDCKEK' },
}

/*
 * Channels, playlists and hashtags are not recommendations of a video, so only video items are
 * checked against the AiSList.
 */
export function withoutAislistVideos(items: SearchItem[], db: Db = defaultDb): SearchItem[] {
	return withoutAislistChannels(
		items,
		(entry) => (entry.kind === 'video' || entry.kind === 'shorts' ? entry.item.channel.id : null),
		db,
	)
}

/* The cache keeps the full page; videos from channels on the AiSList are dropped on every read. */
export async function getTrending(
	type: TrendingType,
	db: Db = defaultDb,
	{ hideAiChannels = true }: AislistOptions = {},
): Promise<SearchItem[]> {
	const page = type === 'gaming' ? 'gaming' : 'livestreams'

	/* Region is not passed: the shared client has one location and per-call overrides would bypass its session. */
	const items = await cached(`invidious-trending:${page}`, TRENDING_TTL_MS, async () => {
		const response = await browse(async () => {
			const client = await youtube()

			return client.actions.execute('/browse', { ...PAGES[page], parse: true })
		})

		return uniqueVideos(collectFeedItems(responseNodes(response.contents)))
	})

	return hideAiChannels ? withoutAislistVideos(items, db) : items
}

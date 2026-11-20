import { type } from 'arktype'
import { Parser, type Innertube } from 'youtubei.js'

import type { AislistOptions } from '#/server/aislist'
import { cached } from '#/server/cache'
import { browse } from '#/server/channel'
import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import type { SearchItem } from '#/server/invidious/search-types'
import { youtube } from '#/server/youtube'

import { collectFeedItems, responseNodes, uniqueVideos } from './feed-items'
import { getTrending, withoutAislistVideos, type TrendingType } from './trending'

/* The region the shared client asks YouTube with (`location` in `server/youtube.ts`), which is upstream's default too. */
const HOME_REGION = 'US'

/* The same pages and lifetime as `getTrending`, which serves the home region. */
const PAGES = {
	gaming: { browseId: 'UCOpNcN46UbXVtpKMrmU4Abg', params: 'Egh0cmVuZGluZw%3D%3D' },
	livestreams: { browseId: 'UC4R8DWoMoI7CAwX8_LjQHig', params: 'EgdsaXZldGFikgEDCKEK' },
}

const TRENDING_TTL_MS = 1_800_000

/* The one field of a browse answer read here; the parser validates the nodes inside it. */
const browseAnswer = type({ 'contents?': 'object' })

/**
 * The region a client asked for, as YouTube's `gl`: two letters in upper case. Upstream upper-cases
 * whatever it gets and lets YouTube judge; here anything else is the home region, so a made-up
 * value can neither reach YouTube nor name a cache entry.
 */
export function trendingRegion(value: string | null): string {
	const region = value?.toUpperCase() ?? ''

	return /^[A-Z]{2}$/u.test(region) ? region : HOME_REGION
}

/*
 * `actions.execute` puts the session's own context, with its one region, into every request. So
 * the request is built here from that context with `gl` replaced, and sent through the session's
 * HTTP client, which adds its headers and visitor id. The body is bytes: the client swaps the
 * context of a string body for the session's. Measured on 2026-11-14 against the gaming page:
 * `US` matched `actions.execute`, `DE` and `JP` each answered their own list.
 */
async function browseRegion(
	client: Innertube,
	page: (typeof PAGES)[keyof typeof PAGES],
	region: string,
): Promise<SearchItem[]> {
	const { context } = client.session
	const body = { ...page, context: { ...context, client: { ...context.client, gl: region } } }

	const response = await client.session.http.fetch('/browse', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: new TextEncoder().encode(JSON.stringify(body)),
	})

	const answer = browseAnswer(await response.json())

	if (answer instanceof type.errors) {
		throw new TypeError(`YouTube answered the ${region} trending page with ${answer.summary}`)
	}

	const parsed = Parser.parseResponse(answer)

	return uniqueVideos(collectFeedItems(responseNodes(parsed.contents)))
}

/**
 * Trending as one region sees it: upstream passes `region` to YouTube as the client's `gl`
 * (`src/invidious/trending.cr` at UPSTREAM.sha). The home region is `getTrending`'s page and
 * cache entry; every other region has an entry of its own.
 */
export async function getRegionalTrending(
	query: { type: TrendingType; region: string },
	db: Db = defaultDb,
	options: AislistOptions = {},
): Promise<SearchItem[]> {
	const { region } = query

	if (region === HOME_REGION) {
		return getTrending(query.type, db, options)
	}

	const page = query.type === 'gaming' ? 'gaming' : 'livestreams'

	const items = await cached(`invidious-trending:${page}:${region}`, TRENDING_TTL_MS, async () => {
		const client = await youtube()

		const videos = await browse(async () => {
			const result = await browseRegion(client, PAGES[page], region)

			return result
		})

		return videos
	})

	return options.hideAiChannels === false ? items : withoutAislistVideos(items, db)
}

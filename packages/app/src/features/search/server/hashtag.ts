import { cached } from '#/server/cache'
import { browse } from '#/server/channel'
import type { SearchItem } from '#/server/invidious/search-types'
import { youtube } from '#/server/youtube'

import { collectFeedItems, responseNodes } from './feed-items'
import { hashtagContinuation } from './hashtag-token'

const HASHTAG_PAGE_SIZE = 60

const HASHTAG_TTL_MS = 300_000

/* Upstream pages by cursor offset into the hashtag feed, 60 items at a time. */
export async function getHashtagPage(hashtag: string, page: number): Promise<SearchItem[]> {
	const cursor = (Math.max(1, page) - 1) * HASHTAG_PAGE_SIZE

	const items = await cached(`invidious-hashtag:${hashtag}:${cursor}`, HASHTAG_TTL_MS, async () => {
		const response = await browse(async () => {
			const client = await youtube()

			return client.actions.execute('/browse', {
				continuation: hashtagContinuation(hashtag, cursor),
				parse: true,
			})
		})

		return collectFeedItems([
			...responseNodes(response.contents),
			...(response.on_response_received_actions ?? []),
			...(response.on_response_received_endpoints ?? []),
		])
	})

	return items
}

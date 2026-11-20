import { YTNodes } from 'youtubei.js'

import { cached, recordYoutubeRequest } from '#/server/cache'
import { HttpError } from '#/server/http'
import type { SearchItem } from '#/server/invidious/search-types'
import { guard } from '#/server/upstream'
import { withTimeout, youtube, YOUTUBE_SEARCH_TIMEOUT_MS } from '#/server/youtube'

import { resolveSearchUrl } from './discovery'
import { field, varint } from './filters'
import { parseOrderedItem, type SearchItemsPage } from './ordered'

function message(tag: number, bytes: number[]): number[] {
	return [...varint(tag * 8 + 2), ...varint(bytes.length), ...bytes]
}

function text(tag: number, value: string): number[] {
	return message(tag, [...new TextEncoder().encode(value)])
}

function base64(bytes: number[]): string {
	return new Uint8Array(bytes).toBase64({ alphabet: 'base64url' })
}

/* Src/invidious/search/ctoken.cr at UPSTREAM.sha (57cc097). */
export function channelSearchContinuation(id: string, query: string, page: number): string {
	const pageOffset = Math.max(0, page - 1) * 30
	const offset = text(15, base64(field(3, pageOffset)))

	const params = [
		...text(2, 'search'),
		...field(6, 1),
		...field(7, 1),
		...field(12, 1),
		...offset,
		...field(23, 0),
	]

	const payload = [
		...text(2, id),
		...text(3, base64(params)),
		...text(11, query),
		...text(35, `browse-feed${id}search`),
	]

	const token = message(80_226_972, payload)

	return encodeURIComponent(base64(token))
}

async function channelId(name: string): Promise<string> {
	if (name.startsWith('UC')) {
		return name
	}

	const result = await cached(`invidious-channel-name:${name}`, 86_400_000, async () => {
		const resolved = await resolveSearchUrl(
			`https://www.youtube.com/user/${encodeURIComponent(name)}`,
		)

		return resolved.kind === 'resolved' ? (resolved.result.ucid ?? null) : null
	})

	if (result === null) {
		throw new HttpError(404, 'NOT_FOUND', 'Channel not found')
	}

	return result
}

export async function searchChannelPage(args: {
	query: string
	channelId: string
	page: number
}): Promise<SearchItemsPage> {
	const id = await channelId(args.channelId)

	async function load(): Promise<SearchItemsPage> {
		const client = await youtube()

		const response = await guard('innertube-browse', async () => {
			recordYoutubeRequest()

			const result = await withTimeout(
				client.actions.execute('/browse', {
					continuation: channelSearchContinuation(id, args.query, args.page),
					parse: true,
				}),
				YOUTUBE_SEARCH_TIMEOUT_MS,
			)

			return result
		})

		const memo = response.contents_memo ?? response.on_response_received_actions_memo
		const sections = memo?.getType(YTNodes.ItemSection) ?? []

		const items =
			sections.length > 0
				? sections.flatMap((section) => section.contents.flatMap(parseOrderedItem))
				: (response.on_response_received_actions ?? []).flatMap((action) =>
						'contents' in action ? (action.contents?.flatMap(parseOrderedItem) ?? []) : [],
					)

		/* YouTube ends a page with a continuation while the channel has more matches. */
		const more = memo?.getType(YTNodes.ContinuationItem, YTNodes.ContinuationItemView) ?? []

		return { items, hasMore: items.length > 0 && more.length > 0 }
	}

	return args.page === 1
		? cached(`channel-search-page:${JSON.stringify([id, args.query])}`, 300_000, load)
		: load()
}

/** The items alone, for the Invidious channel search, which pages by number and has no end marker. */
export async function searchChannelItems(args: {
	query: string
	channelId: string
	page: number
}): Promise<SearchItem[]> {
	const page = await searchChannelPage(args)

	return page.items
}

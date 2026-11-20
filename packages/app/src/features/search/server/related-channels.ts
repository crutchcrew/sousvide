import { type } from 'arktype'
import { YTNodes, type Helpers } from 'youtubei.js'

import { handleFromUrl } from '#/lib/youtube-handle'
import { cached } from '#/server/cache'
import { browse } from '#/server/channel'
import type { SearchChannelData } from '#/server/invidious/search-types'
import { userPictureUrl } from '#/server/proxy-url'
import { youtube } from '#/server/youtube'

import { parseOrderedItem } from './ordered'

/*
 * Upstream's `fetch_related_channels` (`src/invidious/channels/about.cr` at UPSTREAM.sha) browses
 * the channel with the params of its "channels" tab, `{"2:string":"channels"}`.
 */
const CHANNELS_TAB_PARAMS = 'EghjaGFubmVscw%3D%3D'

const RELATED_TTL_MS = 900_000

export interface RelatedChannelsPage {
	channels: SearchChannelData[]
	continuation: string | null
}

/* The tab lists channels as grid cells, which carry no handle text or description. */
function gridChannel(node: YTNodes.GridChannel): SearchChannelData {
	const avatar = node.author.thumbnails.at(0)?.url ?? null

	return {
		id: node.id,
		handle: handleFromUrl(node.endpoint.metadata.url) ?? '',
		displayName: node.author.name,
		/* The avatar host sends protocol-relative URLs ("//yt3.ggpht.com/…"). */
		avatarUrl: userPictureUrl(avatar?.startsWith('//') === true ? `https:${avatar}` : avatar),
		subscriberCountText: node.subscribers.text ?? '',
		videoCountText: node.video_count.text ?? '',
		descriptionSnippet: '',
		verified: node.author.is_verified === true || node.author.is_verified_artist === true,
	}
}

function channelItems(node: Helpers.YTNode): SearchChannelData[] {
	if (node instanceof YTNodes.GridChannel) {
		return [gridChannel(node)]
	}

	return parseOrderedItem(node).flatMap((entry) => (entry.kind === 'channel' ? [entry.item] : []))
}

function continuationToken(memo: Helpers.Memo): string | null {
	const item = memo.getType(YTNodes.ContinuationItem).at(0)
	// oxlint-disable-next-line typescript/no-unsafe-member-access -- youtubei.js exposes untyped endpoint payloads; ArkType validates the token here.
	const token = type('string')(item?.endpoint.payload.token)

	return token instanceof type.errors ? null : token
}

type BrowseArgs = { browseId: string; params: string } | { continuation: string }

async function loadPage(args: BrowseArgs): Promise<RelatedChannelsPage> {
	const response = await browse(async () => {
		const client = await youtube()
		const result = await client.actions.execute('/browse', { ...args, parse: true })

		return result
	})

	/* A first page keeps its nodes under `contents`, a later one under the appended actions. */
	const memo = response.contents_memo ?? response.on_response_received_actions_memo

	if (memo === undefined) {
		return { channels: [], continuation: null }
	}

	const channels = memo
		.getType(YTNodes.GridChannel, YTNodes.Channel)
		.flatMap((node) => channelItems(node))

	/* A page without channels is another tab YouTube fell back to; its token pages that tab. */
	return { channels, continuation: channels.length === 0 ? null : continuationToken(memo) }
}

/**
 * The channels a channel features, one page: upstream's `relatedChannels`. Most channels feature
 * none, which is an empty page. A continuation is YouTube's own token and is served uncached.
 */
export async function getRelatedChannels(
	id: string,
	continuation?: string,
): Promise<RelatedChannelsPage> {
	const page =
		continuation === undefined
			? await cached(`channel:related:${id}`, RELATED_TTL_MS, async () => {
					const first = await loadPage({ browseId: id, params: CHANNELS_TAB_PARAMS })

					return first
				})
			: await loadPage({ continuation })

	return page
}

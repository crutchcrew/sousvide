import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import * as youtubeModule from '#/server/youtube'
import { youtubeSearchChannelFactory } from '#tests/factories/youtube'

import { getRelatedChannels } from './related-channels'

const GRID_ID = 'UCgrid0000000000000000aa'

const LIST_ID = 'UClist0000000000000000bb'

/* No channel with featured channels is recorded in the repository, so the pages are built here. */
const gridChannel = {
	gridChannelRenderer: {
		channelId: GRID_ID,
		title: { simpleText: 'Grid Kitchen' },
		navigationEndpoint: {
			browseEndpoint: { browseId: GRID_ID, canonicalBaseUrl: '/@gridkitchen' },
			commandMetadata: { webCommandMetadata: { url: '/@gridkitchen' } },
		},
		thumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/grid=s88', width: 88, height: 88 }] },
		subscriberCountText: { simpleText: '1.2M subscribers' },
		videoCountText: { simpleText: '321 videos' },
	},
}

function continuationItem(token: string) {
	return {
		continuationItemRenderer: {
			continuationEndpoint: {
				continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
			},
		},
	}
}

function tabPage(items: object[]) {
	const section = { itemSectionRenderer: { contents: [{ gridRenderer: { items } }] } }
	const tab = { tabRenderer: { content: { sectionListRenderer: { contents: [section] } } } }

	return Parser.parseResponse({ contents: { twoColumnBrowseResultsRenderer: { tabs: [tab] } } })
}

function client(response: ReturnType<typeof Parser.parseResponse>) {
	const execute = mock().mockResolvedValue(response)
	// SAFETY: The fake implements only `actions.execute`, the one client call the loader makes.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A browse-only client stub cannot implement the private client surface.
	spyOn(youtubeModule, 'youtube').mockResolvedValue({
		actions: { execute },
	} as unknown as Innertube)

	return execute
}

describe('getRelatedChannels', () => {
	afterEach(() => {
		mock.restore()
	})

	it('reads grid cells and channel rows from the channels tab, once per quarter hour', async () => {
		const listed = youtubeSearchChannelFactory
			.transient({ id: LIST_ID, title: 'List Kitchen', handle: 'listkitchen' })
			.build()

		const execute = client(tabPage([gridChannel, listed, continuationItem('more-channels')]))

		const page = await getRelatedChannels('UCowner00000000000000001')
		await getRelatedChannels('UCowner00000000000000001')

		expect({ page, calls: execute.mock.calls }).toMatchObject({
			page: {
				channels: [
					{
						id: GRID_ID,
						handle: 'gridkitchen',
						displayName: 'Grid Kitchen',
						subscriberCountText: '1.2M subscribers',
						videoCountText: '321 videos',
					},
					{ id: LIST_ID, handle: 'listkitchen', displayName: 'List Kitchen' },
				],
				continuation: 'more-channels',
			},
			calls: [
				[
					'/browse',
					{ browseId: 'UCowner00000000000000001', params: 'EghjaGFubmVscw%3D%3D', parse: true },
				],
			],
		})
		expect(page.channels[0]?.avatarUrl).toContain('grid')
	})

	it('answers an empty page, without a token, for a channel that features none', async () => {
		client(tabPage([continuationItem('home-tab-token')]))

		expect(await getRelatedChannels('UCowner00000000000000002')).toEqual({
			channels: [],
			continuation: null,
		})
	})

	it('replays a continuation as a browse request and reads the appended cells', async () => {
		const execute = client(
			Parser.parseResponse({
				onResponseReceivedActions: [
					{ appendContinuationItemsAction: { continuationItems: [gridChannel] } },
				],
			}),
		)

		const page = await getRelatedChannels('UCowner00000000000000003', 'more-channels')

		expect({
			ids: page.channels.map((channel) => channel.id),
			continuation: page.continuation,
			calls: execute.mock.calls,
		}).toEqual({
			ids: [GRID_ID],
			continuation: null,
			calls: [['/browse', { continuation: 'more-channels', parse: true }]],
		})
	})
})

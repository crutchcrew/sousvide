import { describe, expect, it } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import trendingGaming from './fixtures/trending-gaming.json'
import { parseGridVideo } from './grid-video'

describe('parseGridVideo', () => {
	const now = Date.UTC(2026, 10, 14, 22)

	/* The first item of the Gaming channel's trending tab, recorded on 2026-11-14. */
	const [{ gridVideoRenderer: finals }] =
		trendingGaming.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content
			.sectionListRenderer.contents[0].itemSectionRenderer.contents[0].shelfRenderer.content
			.gridRenderer.items

	it('maps the recorded grid item with its full view count and the byline channel', () => {
		const node = Parser.parseItem({ gridVideoRenderer: finals }, YTNodes.GridVideo)

		expect(node && parseGridVideo(node, now)).toEqual({
			id: 'fFlOTEiQ9x0',
			title: 'GEN vs BLG | WORLDS 2026 | Finals',
			type: 'video',
			duration: 33_091,
			views: 6_586_856,
			publishedAt: now - 2 * 3_600_000,
			scheduledAt: null,
			startedAt: null,
			membersOnly: false,
			channel: {
				id: 'UCvqRdlKsE5Q8mf8YXbdIJLw',
				handle: 'lolesports',
				displayName: 'LoL Esports',
				avatarUrl: null,
			},
		})
	})

	it('marks a stream that is live now by its time overlay, without a length', () => {
		const live = {
			...finals,
			thumbnailOverlays: [
				{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: 'LIVE' }, style: 'LIVE' } },
			],
		}

		const node = Parser.parseItem({ gridVideoRenderer: live }, YTNodes.GridVideo)

		expect(node && parseGridVideo(node, now)).toMatchObject({ type: 'livestream', duration: null })
	})

	it('leaves the channel empty when the item has no byline', () => {
		const { shortBylineText: _byline, ...anonymous } = finals
		const node = Parser.parseItem({ gridVideoRenderer: anonymous }, YTNodes.GridVideo)

		expect(node && parseGridVideo(node, now)).toMatchObject({
			id: 'fFlOTEiQ9x0',
			channel: { id: null, handle: null, displayName: '' },
		})
	})
})

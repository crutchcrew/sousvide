import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'
import { Parser, YTNodes } from 'youtubei.js'

import { youtubeLockupFactory, youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { searchVideoExtras } from './extras'
import trendingGaming from './fixtures/trending-gaming.json'

const flags = {
	is4k: true,
	is8k: true,
	isNew: true,
	isVr180: true,
	isVr360: true,
	is3d: true,
	hasCaptions: true,
	premium: true,
}

describe('extras', () => {
	it('classic video preserves full count, snippets, verification, duration and all badges', () => {
		const raw = youtubeSearchVideoFactory.build()
		const renderer = type('object').assert(raw.videoRenderer)

		const node = Parser.parseItem(
			{
				videoRenderer: {
					...renderer,
					viewCountText: { simpleText: '12,345 views' },
					descriptionSnippet: { runs: [{ text: 'A < B', bold: true }] },
					ownerBadges: [
						{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED', tooltip: 'Verified' } },
					],
					badges: ['4K', '8K', 'New', 'VR180', '360°', '3D', 'CC', 'Members only'].map((label) => ({
						metadataBadgeRenderer: { label },
					})),
				},
			},
			YTNodes.Video,
		)

		if (!node) {
			throw new Error('Factory video must parse')
		}

		expect(searchVideoExtras(node)).toEqual({
			...flags,
			verified: true,
			viewCountText: '12,345 views',
			publishedText: '6 days ago',
			descriptionSnippet: 'A < B',
			descriptionHtml: '<span style="white-space: pre-wrap;"><b>A &lt; B</b></span>',
			lengthText: '21:58',
		})
	})

	it('modern lockup preserves member, date and count metadata', () => {
		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({ membersOnly: true, metadataParts: ['Author', '12,345 views', '1 month ago'] })
				.build(),
			YTNodes.LockupView,
		)

		if (!node) {
			throw new Error('Factory lockup must parse')
		}

		expect(searchVideoExtras(node)).toMatchObject({
			premium: true,
			viewCountText: '12,345 views',
			publishedText: '1 month ago',
		})
	})

	it('simple description text is escaped in descriptionHtml', () => {
		const renderer = type('object').assert(youtubeSearchVideoFactory.build().videoRenderer)

		const node = Parser.parseItem(
			{
				videoRenderer: {
					...renderer,
					descriptionSnippet: { simpleText: '<script>alert(1)</script>' },
				},
			},
			YTNodes.Video,
		)

		if (!node) {
			throw new Error('Factory video must parse')
		}

		expect(searchVideoExtras(node).descriptionHtml).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
	})

	it('verification is not inferred from an author name containing VERIFIED', () => {
		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({ durationText: '12:34', metadataParts: ['VERIFIED', '1 view'] })
				.build(),
			YTNodes.LockupView,
		)

		if (!node) {
			throw new Error('Factory lockup must parse')
		}

		expect(searchVideoExtras(node)).toMatchObject({ verified: false, lengthText: '12:34' })
	})

	describe('a grid video', () => {
		/* The first item of the Gaming channel's trending tab, recorded on 2026-11-14. */
		const [{ gridVideoRenderer: finals }] =
			trendingGaming.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content
				.sectionListRenderer.contents[0].itemSectionRenderer.contents[0].shelfRenderer.content
				.gridRenderer.items

		it('reads the full count, the published text, verification and the length', () => {
			const node = Parser.parseItem({ gridVideoRenderer: finals }, YTNodes.GridVideo)

			expect(node && searchVideoExtras(node)).toEqual({
				verified: true,
				viewCountText: '6,586,856 views',
				publishedText: 'Streamed 2h ago',
				lengthText: '9:11:31',
			})
		})

		it('has no length while the stream is live', () => {
			const live = {
				...finals,
				thumbnailOverlays: [
					{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: 'LIVE' }, style: 'LIVE' } },
				],
			}

			const node = Parser.parseItem({ gridVideoRenderer: live }, YTNodes.GridVideo)

			expect(node && searchVideoExtras(node)).toMatchObject({ lengthText: '' })
		})
	})
})

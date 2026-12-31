import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import { channelFactory } from '#tests/factories/channel'
import { createTestDb } from '#tests/setup/db'

import { evictCached } from './cache'
import { store } from './cache-lru'
import * as channel from './channel'
import { readCount, readHeader } from './channel'

const { db } = createTestDb()

const videoIcon = {
	startIndex: 5,
	length: 0,
	element: {
		type: {
			imageType: {
				image: {
					sources: [
						{
							customImageSource: {
								youtubeIconSource: { clientResource: { icon: 'YTICON_OUTLINE_VIDEO_S24' } },
							},
						},
					],
				},
			},
		},
	},
	alignment: 'ALIGNMENT_VERTICAL_CENTER',
}

/** A modern channel header cut to its metadata rows, one part per entry. */
function pageHeader(parts: { content: string; attachmentRuns?: unknown[] }[]) {
	const header = Parser.parseItem(
		{
			pageHeaderRenderer: {
				pageTitle: 'alt-J',
				content: {
					pageHeaderViewModel: {
						metadata: {
							contentMetadataViewModel: {
								metadataRows: [{ metadataParts: parts.map((text) => ({ text })) }],
							},
						},
					},
				},
			},
		},
		YTNodes.PageHeader,
	)

	return header ?? undefined
}

function stubPage() {
	const videos = mock(async () => ({ videos: [] }))
	const streams = mock(async () => ({ videos: [] }))

	/* SAFETY: These empty-channel refreshes read only the supplied metadata and tab methods. */
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A partial youtubei.js page stands in for its class with private fields.
	const page = {
		metadata: { title: 'Test channel' },
		has_videos: true,
		has_live_streams: true,
		getVideos: videos,
		getLiveStreams: streams,
	} as unknown as Awaited<ReturnType<typeof channel.getChannelPage>>

	const request = spyOn(channel, 'fetchChannelPage').mockResolvedValue(page)
	spyOn(channel, 'fetchRss').mockResolvedValue([])

	return { request, videos, streams }
}

describe('channel', () => {
	afterEach(() => {
		mock.restore()
		evictCached('channel:')
	})

	describe('page lifetime', () => {
		it('shares one uncached page between the background refresh tabs', async () => {
			const { id } = await channelFactory.transient({ db }).create()
			const { request, videos, streams } = stubPage()

			await channel.refreshChannel(id, { streams: true, db })

			expect(request).toHaveBeenCalledTimes(1)
			expect(videos).toHaveBeenCalledTimes(1)
			expect(streams).toHaveBeenCalledTimes(1)
			expect([...store.keys()].filter((key) => key.startsWith('channel:page:'))).toEqual([])
		})

		it('shares one cached page between the visitor and uploads refresh', async () => {
			const { id } = await channelFactory.transient({ db }).create()
			const { request } = stubPage()
			const refresh = channel.refreshChannel
			spyOn(channel, 'refreshChannel').mockImplementation(async (channelId, options) =>
				refresh(channelId, { ...options, db }),
			)

			await Promise.all([channel.getChannelPage(id), channel.getChannelUploads(id)])

			expect(request).toHaveBeenCalledTimes(1)
			expect(store.has(`channel:page:${id}`)).toBe(true)
		})
	})

	describe('readHeader', () => {
		it('reads the counts YouTube labels with words', () => {
			const header = pageHeader([
				{ content: '@altj' },
				{ content: '1.23M subscribers' },
				{ content: '196 videos' },
			])

			expect(readHeader(header)).toMatchObject({
				subscribersText: '1.23M subscribers',
				videosText: '196 videos',
			})
		})

		it('splits the counts YouTube marks with icons at the video icon', () => {
			// As YouTube sent it for alt-J on 2026-12-19: a person icon leads, the video icon sits at 5.
			const header = pageHeader([
				{ content: '@altj' },
				{ content: '1.23M196', attachmentRuns: [videoIcon] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: '1.23M', videosText: '196' })
		})

		it('splits the icon counts beside a handle that ends in a label', () => {
			const header = pageHeader([
				{ content: '@studio-videos' },
				{ content: '1.23M196', attachmentRuns: [videoIcon] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: '1.23M', videosText: '196' })
		})

		it('reads only the videos when the subscriber count is hidden', () => {
			const header = pageHeader([
				{ content: '196', attachmentRuns: [{ ...videoIcon, startIndex: 0 }] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: undefined, videosText: '196' })
		})

		it('reads nothing from a part without words or a video icon', () => {
			expect(readHeader(pageHeader([{ content: '@altj' }]))).toMatchObject({
				subscribersText: undefined,
				videosText: undefined,
			})
		})
	})

	describe('readCount', () => {
		it('reads a count, and none from an empty text', () => {
			expect(readCount('1.23M')).toBe(1_230_000)
			expect(readCount('196 videos')).toBe(196)
			expect(readCount('')).toBeNull()
		})
	})
})

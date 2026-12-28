import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser } from 'youtubei.js'

import * as channel from '#/server/channel'
import { circuitStates } from '#/server/upstream'
import * as videoModule from '#/server/video'
import { uploadFactory } from '#tests/factories/video'
import { youtubeLockupFactory } from '#tests/factories/youtube'

import { getChannelTabData } from './server/tab-data'

/** A channel page whose videos tab lists a new upload and one too old for the RSS feed. */
function mockVideosTab({ live = false } = {}) {
	const videos = ['newupload01', 'oldupload01'].map((id) =>
		Parser.parseItem(
			youtubeLockupFactory
				.transient(
					live
						? { id, live }
						: { id, durationText: '4:05', metadataParts: ['21K views', '1 day ago'] },
				)
				.build(),
		),
	)

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Only the videos tab's fields are read on this path.
	const page = {
		metadata: { title: 'Example', avatar: [] },
		has_videos: true,
		getVideos: mock().mockResolvedValue({
			videos,
			memo: { getType: () => [] },
			page: {},
		}),
	} as unknown as Awaited<ReturnType<typeof channel.getChannelPage>>

	spyOn(channel, 'getChannelPage').mockResolvedValue(page)
}

async function views(id: string) {
	const { videos } = await getChannelTabData(id, 'videos')

	return videos.map((video) => video.views)
}

describe('tab-data', () => {
	afterEach(() => {
		mock.restore()

		// The circuits are shared by every spec in the process
		Object.assign(globalThis.sousvideUpstreamCircuits?.['rss-uploads'] ?? {}, {
			state: 'closed',
			failures: 0,
		})
	})

	it('takes exact views from the RSS feed and keeps rounded ones for older videos', async () => {
		mockVideosTab()

		const fetchRss = spyOn(channel, 'fetchRss').mockResolvedValue([
			uploadFactory.build({ id: 'newupload01', views: 20_727 }),
		])

		expect(await views('UCexactxxxxxxxxxxxxxxxxx')).toEqual([20_727, 21_000])
		expect(fetchRss.mock.calls).toEqual([['UCexactxxxxxxxxxxxxxxxxx', 'videos']])
	})

	it('keeps the rounded views when the RSS feed is down', async () => {
		mockVideosTab()
		spyOn(channel, 'fetchRss').mockRejectedValue(new Error('down'))

		expect(await views('UCrssdownxxxxxxxxxxxxxxx')).toEqual([21_000, 21_000])
	})

	it('does not wait for an RSS feed that hangs', async () => {
		mockVideosTab()
		spyOn(channel, 'fetchRss').mockReturnValue(Promise.withResolvers<channel.Upload[]>().promise)

		expect(await views('UCrssslowxxxxxxxxxxxxxxx')).toEqual([21_000, 21_000])
	})

	it('leaves the count of a video on air alone', async () => {
		mockVideosTab({ live: true })
		spyOn(videoModule, 'getVideoInfo').mockRejectedValue(new Error('down'))
		spyOn(channel, 'fetchRss').mockResolvedValue([
			uploadFactory.build({ id: 'newupload01', views: 20_727 }),
		])

		expect(await views('UConairxxxxxxxxxxxxxxxxx')).toEqual([0, 0])
	})

	it('keeps the channel feed available when the feeds of one kind fail', async () => {
		spyOn(globalThis, 'fetch').mockImplementation(
			Object.assign(async () => new Response('', { status: 503 }), {
				preconnect: fetch.preconnect,
			}),
		)

		for (let attempt = 0; attempt < 5; attempt += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- the breaker counts consecutive failures
			await channel.fetchRss('UCbreakerxxxxxxxxxxxxxxx', 'videos').catch(() => null)
		}

		expect(circuitStates()).toMatchObject({ rss: 'closed', 'rss-uploads': 'open' })
	})
})

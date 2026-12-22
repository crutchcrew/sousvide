import { describe, expect, it, spyOn } from 'bun:test'

import * as videos from '#/server/video'
import { videoInfoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import * as liveViewers from './live-viewers'
import { setupWatchDocumentTests } from './watch-document-test-harness'

/* The real lookup, kept before the harness spies on it, to read a station back from a database. */
const realGetVideoInfo = videos.getVideoInfo

describe('loadWatchDocument for a station already in the database', () => {
	const { loaded, videoId: currentVideoId } = setupWatchDocumentTests()

	/** The station saved while it broadcast, then the counts part with YouTube saying `isLive` now. */
	async function stationCounts(isLive: boolean) {
		const videoId = currentVideoId()
		const { db } = createTestDb()

		const station = videoInfoFactory.build({ id: videoId, type: 'station', isLive: true })

		await videos.fillVideo(videoId, { db, fetch: async () => station })

		const live = spyOn(liveViewers, 'getLiveStatus').mockResolvedValue({
			viewers: 42,
			title: 'Renamed',
		})

		spyOn(videos, 'getVideoInfo').mockImplementation(async (id) =>
			realGetVideoInfo(id, { db, fetchFromYoutube: async () => ({ ...station, isLive }) }),
		)

		const { counts } = await loaded(null, { parts: ['counts'] })

		return { asked: live.mock.calls.length, liveViewers: counts?.liveViewers }
	}

	it('answers the live count while the station broadcasts', async () => {
		expect(await stationCounts(true)).toEqual({ asked: 1, liveViewers: 42 })
	})

	it('asks for no live count once the station is offline', async () => {
		expect(await stationCounts(false)).toEqual({ asked: 0, liveViewers: null })
	})
})

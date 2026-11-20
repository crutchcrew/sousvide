import { describe, expect, it } from 'bun:test'

import { clearAislistCache } from '#/server/aislist'
import type { SearchItem } from '#/server/invidious/search-types'
import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { feedCardFactory } from '#tests/factories/feed-card'
import { createTestDb } from '#tests/setup/db'

import { withoutAislistVideos } from './trending'

describe('withoutAislistVideos', () => {
	it('leaves videos from AiSList channels out and keeps the rest of the page', async () => {
		const { db } = createTestDb()
		const [kept, listed] = feedCardFactory.buildList(2)

		const playlist: SearchItem = {
			kind: 'playlist',
			item: {
				id: 'PL0000000000',
				title: 'Mix',
				thumbnailUrl: null,
				author: 'Anyone',
				authorId: listed.channel.id ?? '',
				verified: false,
				videoCount: 0,
				videos: [],
			},
		}

		const page: SearchItem[] = [
			{ kind: 'video', item: kept },
			{ kind: 'shorts', item: listed },
			playlist,
		]

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.channel.id ?? '' })
		clearAislistCache()

		expect(withoutAislistVideos(page, db)).toEqual([{ kind: 'video', item: kept }, playlist])
		expect(page).toHaveLength(3)
	})
})

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistVideoRowFactory } from '#tests/factories/playlist-video'

import * as playlistPage from './playlist-page'
import { loadQueue } from './queue'

describe('loadQueue', () => {
	afterEach(() => {
		mock.restore()
	})

	const later = Date.now() + 86_400_000

	it('leaves out what cannot be watched of a local playlist', async () => {
		const row = { title: 'Title', duration: 60 }

		spyOn(playlistPage, 'loadPlaylistPage').mockResolvedValue({
			kind: 'local',
			id: 'mixed',
			title: 'Mixed',
			description: '',
			privacy: 'unlisted',
			videoCount: 5,
			updatedAt: null,
			videos: [
				playlistVideoRowFactory.build({ ...row, videoId: 'firstVideo0' }),
				playlistVideoRowFactory.build({ ...row, videoId: 'membersVid0', membersOnly: true }),
				playlistVideoRowFactory.build({ ...row, videoId: 'goneVideo00', unavailable: true }),
				playlistVideoRowFactory.build({
					...row,
					videoId: 'upcomingVd0',
					scheduledAt: new Date(later),
				}),
				playlistVideoRowFactory.build({ ...row, videoId: 'lastVideo00' }),
			],
			olderSearch: null,
			canEdit: false,
		})

		const queue = await loadQueue(null, 'mixed')

		expect(queue?.items.map(({ id }) => id)).toEqual(['firstVideo0', 'lastVideo00'])
	})

	it('leaves out what cannot be watched of a YouTube playlist', async () => {
		spyOn(playlistPage, 'loadPlaylistPage').mockResolvedValue({
			kind: 'youtube',
			header: { title: 'Mixed', author: '', videoCount: 4 },
			videos: [
				feedCardFactory.build({ id: 'membersVid0', membersOnly: true }),
				feedCardFactory.build({ id: 'firstVideo0' }),
				feedCardFactory.build({ id: 'upcomingVd0', type: 'livestream', scheduledAt: later }),
				feedCardFactory.build({ id: 'liveStream0', type: 'livestream', duration: null }),
			],
			olderSearch: null,
		})

		const queue = await loadQueue(null, 'PLmixed')

		expect(queue?.items.map(({ id }) => id)).toEqual(['firstVideo0', 'liveStream0'])
	})
})

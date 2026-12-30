import { describe, expect, it } from 'bun:test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { relatedItem } from './queue'

describe('relatedItem', () => {
	const currentVideo = feedCardFactory.build({ id: 'currentVid0' })
	const firstVideo = feedCardFactory.build({ id: 'firstVideo0', duration: 600 })
	const secondVideo = feedCardFactory.build({ id: 'secondVide0' })
	const guest = { currentId: currentVideo.id, hidden: null }

	it('picks the first related video, as the queue shows it', () => {
		const retitled = { ...firstVideo, title: 'Voted', originalTitle: firstVideo.title }

		expect(relatedItem([retitled, secondVideo], guest)).toEqual({
			id: 'firstVideo0',
			title: 'Voted',
			originalTitle: firstVideo.title,
			channel: firstVideo.channel.displayName,
			duration: 600,
		})
	})

	it.each([
		['the current video', currentVideo],
		['a short', feedCardFactory.build({ type: 'short', duration: null })],
		['a live stream', feedCardFactory.build({ type: 'livestream', duration: null })],
		['a stream the listing gave no type', feedCardFactory.build({ duration: null })],
		['an upcoming video', feedCardFactory.build({ scheduledAt: Date.UTC(2027, 0, 1) })],
		['a station', feedCardFactory.build({ type: 'station' })],
	])('passes over %s', (_name, skippedVideo) => {
		expect(relatedItem([skippedVideo, secondVideo], guest)).toMatchObject({ id: 'secondVide0' })
	})

	it('passes over a video the viewer hid and a video of a channel the viewer hid', () => {
		const hiddenVideo = feedCardFactory.build({ id: 'hiddenVide0' })

		const hiddenChannelVideo = feedCardFactory.build(
			{},
			{ transient: { channelId: () => 'UChiddenChannel000000000' } },
		)

		const hidden = {
			videos: new Set(['hiddenVide0']),
			channels: new Set(['UChiddenChannel000000000']),
		}

		expect(
			relatedItem([hiddenVideo, hiddenChannelVideo, secondVideo], {
				currentId: currentVideo.id,
				hidden,
			}),
		).toMatchObject({ id: 'secondVide0' })
	})

	it('picks a finished live stream', () => {
		const vodVideo = feedCardFactory.build({ id: 'finishedLv0', type: 'vod' })

		expect(relatedItem([vodVideo], guest)).toMatchObject({ id: 'finishedLv0' })
	})

	it('returns null when no related video is left', () => {
		expect(relatedItem([currentVideo], guest)).toBeNull()
	})
})

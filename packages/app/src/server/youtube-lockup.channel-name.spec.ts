import { describe, expect, it } from 'bun:test'

import { Parser } from 'youtubei.js'

import courseLockups from '#tests/fixtures/youtube-course-lockups.json'

import { parseLockup } from './youtube'

describe('the channel name of a video lockup', () => {
	/* Recorded from two courses and a playlist on 2026-12-31, with the names, ids and links replaced. */
	it.each([
		['a course video, which has no name row', courseLockups.courseVideo, 'Example University'],
		[
			'a course video with only a badge under its views',
			courseLockups.courseVideoWithEmptyRow,
			'Example Academy',
		],
		['a playlist video with a name row', courseLockups.namedVideo, 'Example Code'],
	])('names the channel of %s', (_, lockup, channelName) => {
		expect(parseLockup(Parser.parseItem(lockup))?.channelName).toBe(channelName)
	})

	it('leaves the channel nameless rather than naming it after its views', () => {
		const { lockupViewModel } = structuredClone(courseLockups.courseVideo)
		lockupViewModel.metadata.lockupMetadataViewModel.image.decoratedAvatarViewModel.a11yLabel = ''

		expect(parseLockup(Parser.parseItem({ lockupViewModel }))).toMatchObject({
			channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
			channelName: null,
			views: 669_000,
		})
	})
})

import { describe, expect, it } from 'bun:test'

import { preparedSegmentFactory } from '#tests/factories/prepared-segment'

import { forwardSkipTarget } from './sponsorblock-segments'

describe('forwardSkipTarget', () => {
	it('is where skipping the offered segment lands', () => {
		const sponsorSegment = preparedSegmentFactory.build({ end: 60 })

		expect(forwardSkipTarget({ segment: sponsorSegment, to: 60 })).toBe(60)
	})

	it('is null without a prompt', () => {
		expect(forwardSkipTarget(null)).toBeNull()
	})

	it('is null for a mute prompt, which a forward seek does not accept', () => {
		const muteSegment = preparedSegmentFactory.build({ category: 'music_offtopic', action: 'mute' })

		expect(forwardSkipTarget({ segment: muteSegment, to: 60 })).toBeNull()
	})
})

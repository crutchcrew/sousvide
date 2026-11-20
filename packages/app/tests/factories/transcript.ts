import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { TranscriptCue, TranscriptTrack } from '#/lib/transcript'

/** A manual English caption track. */
export const transcriptTrackFactory = Factory.define<TranscriptTrack>(() => ({
	languageCode: 'en',
	name: 'English',
	kind: '',
}))

/** One line; the cues of a list follow each other, two seconds each. */
export const transcriptCueFactory = Factory.define<TranscriptCue>(({ sequence }) => ({
	startMs: (sequence - 1) * 2000,
	durationMs: 2000,
	text: faker.lorem.sentence(),
}))

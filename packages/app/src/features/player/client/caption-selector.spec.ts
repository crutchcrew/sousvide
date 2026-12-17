import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import type { TranscriptCue, TranscriptTrack } from '@sousvide/player/transcript'

import { transcriptCueFactory, transcriptTrackFactory } from '#tests/factories/transcript'

import { captionSelector, type CaptionState } from './captions'

const englishTrack = transcriptTrackFactory.build()

const germanTrack = transcriptTrackFactory.build({ languageCode: 'de', name: 'German' })

const englishCues = transcriptCueFactory.buildList(2)

const germanCues = transcriptCueFactory.buildList(2)

/** A selector whose transcript requests the spec answers, and everything it published. */
function selecting() {
	const published: CaptionState[] = []
	const load = mock<(track: TranscriptTrack) => Promise<TranscriptCue[]>>()

	const select = captionSelector(load, (state) => {
		published.push(state)
	})

	return { published, load, select }
}

describe('captionSelector', () => {
	beforeEach(() => {
		spyOn(invariant, 'error').mockImplementation(() => {
			// The failed loads below are expected; keep them out of the test output.
		})
	})

	afterEach(() => {
		mock.restore()
	})

	it('publishes the selection at once, then its cues', async () => {
		const { published, load, select } = selecting()

		load.mockResolvedValue(englishCues)
		await select(englishTrack)

		expect(published).toEqual([
			{ track: englishTrack, cues: [] },
			{ track: englishTrack, cues: englishCues },
		])
	})

	it('clears the cues when captions are turned off, without a request', async () => {
		const { published, load, select } = selecting()

		await select(null)

		expect(published).toEqual([{ track: null, cues: [] }])
		expect(load).not.toHaveBeenCalled()
	})

	it('turns captions off again when the load fails', async () => {
		const { published, load, select } = selecting()

		load.mockRejectedValue(new Error('503'))
		await select(englishTrack)

		expect(published.at(-1)).toEqual({ track: null, cues: [] })
	})

	describe('when an earlier selection answers after a later one', () => {
		it('keeps the cues of the later track', async () => {
			const { published, load, select } = selecting()
			const english = Promise.withResolvers<TranscriptCue[]>()

			load.mockReturnValueOnce(english.promise).mockResolvedValueOnce(germanCues)

			const slow = select(englishTrack)

			await select(germanTrack)
			english.resolve(englishCues)
			await slow

			expect(published.at(-1)).toEqual({ track: germanTrack, cues: germanCues })
		})

		it('stays off after Off', async () => {
			const { published, load, select } = selecting()
			const english = Promise.withResolvers<TranscriptCue[]>()

			load.mockReturnValueOnce(english.promise)

			const slow = select(englishTrack)

			await select(null)
			english.resolve(englishCues)
			await slow

			expect(published.at(-1)).toEqual({ track: null, cues: [] })
		})

		it('keeps the later track when the earlier load fails', async () => {
			const { published, load, select } = selecting()
			const english = Promise.withResolvers<TranscriptCue[]>()

			load.mockReturnValueOnce(english.promise).mockResolvedValueOnce(germanCues)

			const slow = select(englishTrack)

			await select(germanTrack)
			english.reject(new Error('503'))
			await slow

			expect(published.at(-1)).toEqual({ track: germanTrack, cues: germanCues })
		})
	})
})

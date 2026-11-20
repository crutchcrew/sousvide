import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import type { TranscriptCue, TranscriptTrack } from '#/lib/transcript'
import { transcriptCueFactory, transcriptTrackFactory } from '#tests/factories/transcript'

import { captionSelector, captionSpans, linesAt, trackLabel, type CaptionState } from './captions'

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

describe('captions', () => {
	describe('trackLabel', () => {
		it('is the name of a manual track', () => {
			expect(trackLabel(englishTrack)).toBe('English')
		})

		it('adds "(auto-generated)" to a speech-recognition track', () => {
			expect(trackLabel(transcriptTrackFactory.build({ kind: 'asr' }))).toBe(
				'English (auto-generated)',
			)
		})

		it('keeps a name that already says so', () => {
			const namedTrack = transcriptTrackFactory.build({
				kind: 'asr',
				name: 'English (auto-generated)',
			})

			expect(trackLabel(namedTrack)).toBe('English (auto-generated)')
		})
	})

	describe('linesAt', () => {
		const firstCue = transcriptCueFactory.build({ startMs: 1000, durationMs: 2000, text: 'first' })

		it('shows a cue from its start', () => {
			expect(linesAt([firstCue], 1)).toEqual(['first'])
		})

		it('shows nothing before a cue starts', () => {
			expect(linesAt([firstCue], 0.999)).toEqual([])
		})

		it('shows nothing from the moment a cue ends', () => {
			expect(linesAt([firstCue], 3)).toEqual([])
		})

		describe('with rolling cues that overlap', () => {
			const rollingCues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 6000, text: 'one' }),
				transcriptCueFactory.build({ startMs: 2000, durationMs: 6000, text: 'two' }),
				transcriptCueFactory.build({ startMs: 4000, durationMs: 6000, text: 'three' }),
			]

			it('shows both lines while two overlap, oldest first', () => {
				expect(linesAt(rollingCues, 3)).toEqual(['one', 'two'])
			})

			it('shows only the newest two while three overlap', () => {
				expect(linesAt(rollingCues, 5)).toEqual(['two', 'three'])
			})
		})
	})

	describe('captionSpans', () => {
		it('gives a cue its own stretch', () => {
			const cue = transcriptCueFactory.build({ startMs: 1000, durationMs: 2000, text: 'first' })

			expect(captionSpans([cue])).toEqual([{ start: 1, end: 3, lines: ['first'] }])
		})

		it('leaves a gap between cues that do not touch', () => {
			const cues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 1000, text: 'first' }),
				transcriptCueFactory.build({ startMs: 3000, durationMs: 1000, text: 'second' }),
			]

			expect(captionSpans(cues)).toEqual([
				{ start: 0, end: 1, lines: ['first'] },
				{ start: 3, end: 4, lines: ['second'] },
			])
		})

		it('splits rolling cues where the lines change, with the newest two in each stretch', () => {
			const rollingCues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 6000, text: 'one' }),
				transcriptCueFactory.build({ startMs: 2000, durationMs: 6000, text: 'two' }),
				transcriptCueFactory.build({ startMs: 4000, durationMs: 6000, text: 'three' }),
			]

			expect(captionSpans(rollingCues)).toEqual([
				{ start: 0, end: 2, lines: ['one'] },
				{ start: 2, end: 4, lines: ['one', 'two'] },
				{ start: 4, end: 6, lines: ['two', 'three'] },
				{ start: 6, end: 8, lines: ['two', 'three'] },
				{ start: 8, end: 10, lines: ['three'] },
			])
		})
	})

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
})

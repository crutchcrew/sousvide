import { afterAll, describe, expect, it } from 'bun:test'

import { Window } from 'happy-dom'

import { transcriptCueFactory } from '../../tests/factories/transcript'
import { isPresentedNatively, nativeCaptions } from './native-captions'

const page = new Window({ url: 'http://localhost' })

const browserGlobals = { document: page.document, VTTCue: page.VTTCue }

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const rollingCues = [
	transcriptCueFactory.build({ startMs: 0, durationMs: 4000, text: 'one' }),
	transcriptCueFactory.build({ startMs: 2000, durationMs: 4000, text: 'two' }),
]

/** What the browser would draw: each text track's mode and the text of its cues. */
function drawn(video: HTMLVideoElement) {
	return [...video.textTracks].map((track) => ({
		mode: track.mode,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: the attachment adds VTTCues only.
		cues: [...(track.cues ?? [])].map((cue) => (cue as VTTCue).text),
	}))
}

describe('native-captions', () => {
	afterAll(async () => {
		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})

	describe('isPresentedNatively', () => {
		it('is false for a video on the page', () => {
			expect(isPresentedNatively(document.createElement('video'))).toBe(false)
		})

		it.each(['picture-in-picture', 'fullscreen'])(
			'is true in WebKit presentation mode %s',
			(mode) => {
				const video = Object.assign(document.createElement('video'), {
					webkitPresentationMode: mode,
				})

				expect(isPresentedNatively(video)).toBe(true)
			},
		)

		it('is false in the inline presentation mode', () => {
			const video = Object.assign(document.createElement('video'), {
				webkitPresentationMode: 'inline',
			})

			expect(isPresentedNatively(video)).toBe(false)
		})

		it('is true in native fullscreen', () => {
			const video = Object.assign(document.createElement('video'), {
				webkitDisplayingFullscreen: true,
			})

			expect(isPresentedNatively(video)).toBe(true)
		})
	})

	describe('nativeCaptions', () => {
		it('adds no text track while there is nothing for the browser to draw', () => {
			const video = document.createElement('video')

			nativeCaptions({ nativeCaptionCues: [] })(video)

			expect(drawn(video)).toEqual([])
		})

		it('shows a text track with one cue per stretch of unchanged lines', () => {
			const video = document.createElement('video')

			nativeCaptions({ nativeCaptionCues: rollingCues })(video)

			expect(drawn(video)).toEqual([{ mode: 'showing', cues: ['one', 'one\ntwo', 'two'] }])
		})

		it('escapes what WebVTT would read as markup', () => {
			const video = document.createElement('video')
			const cue = transcriptCueFactory.build({ text: 'x < y & I <3 it' })

			nativeCaptions({ nativeCaptionCues: [cue] })(video)

			expect(drawn(video)).toEqual([{ mode: 'showing', cues: ['x &lt; y &amp; I &lt;3 it'] }])
		})

		it('empties and disables the track when the cues go', () => {
			const video = document.createElement('video')
			const leave = nativeCaptions({ nativeCaptionCues: rollingCues })(video)

			leave?.()

			expect(drawn(video)).toEqual([{ mode: 'disabled', cues: [] }])
		})

		it('uses the same track for the next cues', () => {
			const video = document.createElement('video')
			const leave = nativeCaptions({ nativeCaptionCues: rollingCues })(video)

			leave?.()
			nativeCaptions({ nativeCaptionCues: rollingCues.slice(0, 1) })(video)

			expect(drawn(video)).toEqual([{ mode: 'showing', cues: ['one'] }])
		})
	})
})

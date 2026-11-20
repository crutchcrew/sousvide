import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'bun:test'

import { Window } from 'happy-dom'

import { playbackFactory } from '#tests/factories/playback'
import { playerTrackFactory } from '#tests/factories/player-track'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import { loadingEngine, setTracks, setupEngineTests, shaka } from './engine-test-harness'

/* What the decode-cap engine specs share: a playing 60 fps VP9 ladder whose frame counts a spec sets,
 * fake timers for the 2 s frame checks, and a localStorage for the caps a video keeps for the next. */

const playback = playbackFactory.build()

const vp9p60Track = playerTrackFactory.params({
	frameRate: 60,
	videoCodec: 'vp09.00.51.08',
	active: false,
})

const vp9p60Ladder = [480, 1080, 2160].map((height) =>
	vp9p60Track.build({ width: (height * 16) / 9, height }),
)

/** What `GET /api/watch/<id>` answers for a later load. */
export const laterWatch = { ...watchDocumentFactory.build(), playback: playbackFactory.build() }

/** The engine hooks, plus fake timers, a visible page and a localStorage emptied after each spec. */
export function setupDecodeTests(): void {
	setupEngineTests()

	const storagePage = new Window({ url: 'http://localhost' })

	beforeAll(() => {
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			value: storagePage.localStorage,
		})
	})

	beforeEach(() => {
		vi.useFakeTimers()
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
	})

	afterEach(() => {
		storagePage.localStorage.clear()
		Reflect.deleteProperty(document, 'visibilityState')
	})

	afterAll(async () => {
		Reflect.deleteProperty(globalThis, 'localStorage')
		await storagePage.happyDOM.close()
	})
}

/** Shows frames of the nominal `height` (16:9), as the element reports them. */
export function showFrames(video: HTMLVideoElement, height: number): void {
	Object.defineProperties(video, {
		videoWidth: { configurable: true, value: (height * 16) / 9 },
		videoHeight: { configurable: true, value: height },
	})
}

/** A loaded engine playing the 480p-2160p VP9 ladder at `height` on screen, in Auto. */
/** What `play` and `showFrames` drive: the element's cumulative frame counts. */
export interface FrameCounts {
	droppedVideoFrames: number
	totalVideoFrames: number
}

export async function decodingEngine(
	height = 2160,
): Promise<Awaited<ReturnType<typeof loadingEngine>> & { frames: FrameCounts }> {
	const loaded = await loadingEngine(false, playback, {
		preferred: 'auto',
		cellular: 'auto',
		minimum: '144p',
	})

	setTracks(vp9p60Ladder)
	loaded.player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
	loaded.player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))

	const frames: FrameCounts = { droppedVideoFrames: 0, totalVideoFrames: 0 }
	Object.defineProperties(loaded.video, {
		paused: { configurable: true, value: false },
		getVideoPlaybackQuality: { configurable: true, value: () => ({ ...frames }) },
	})
	showFrames(loaded.video, height)
	loaded.video.dispatchEvent(new Event('playing'))

	return { ...loaded, frames }
}

/** Plays `checks` frame checks of 120 frames each, `dropped` of them dropped. */
export function play(
	frames: { droppedVideoFrames: number; totalVideoFrames: number },
	checks: number,
	dropped = 0,
): void {
	for (let check = 0; check < checks; check += 1) {
		frames.droppedVideoFrames += dropped
		frames.totalVideoFrames += 120
		vi.advanceTimersByTime(2000)
	}
}

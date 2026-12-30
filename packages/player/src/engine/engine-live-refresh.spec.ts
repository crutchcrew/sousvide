import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { loadingEngine, pending, settleFetch, setupEngineTests, shaka } from './engine-test-harness'

const HOUR_MS = 60 * 60_000

const NOW_SECS = 1_794_078_000

/** A live stream whose URLs expire in six hours. */
function livePlayback() {
	return playbackFactory.build({
		mode: 'live',
		durationSecs: null,
		manifest: {
			kind: 'url',
			url: `https://manifest.googlevideo.com/api/manifest/dash/expire/${NOW_SECS + 6 * 60 * 60}/id/live/`,
			format: 'dash',
		},
	})
}

/** Has Shaka's next load fail, as it does when the manifest can't be fetched. */
function failNextLoad() {
	const load = spyOn(shaka.Player.prototype, 'load').mockRejectedValueOnce(
		new shaka.util.Error(
			shaka.util.Error.Severity.CRITICAL,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.BAD_HTTP_STATUS,
		),
	)

	pending.push(() => {
		load.mockRestore()
	})
}

describe('player engine live refresh after a failed load', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(NOW_SECS * 1000)
	})

	afterEach(() => {
		setSystemTime()
	})

	it('starts nothing hours after a first load that failed', async () => {
		const { engine, video, lookup, onStatus, finishLoad } = await loadingEngine()
		const play = spyOn(video, 'play').mockResolvedValue()
		failNextLoad()
		await finishLoad(livePlayback())
		expect(onStatus).toHaveBeenLastCalledWith('error')
		// The sleep timer takes this for a video that nothing starts any more.
		expect(engine.loading).toBe(false)

		lookup.mockClear()
		vi.advanceTimersByTime(6 * HOUR_MS)
		await settleFetch()
		expect(lookup).not.toHaveBeenCalled()
		expect(play).not.toHaveBeenCalled()
	})

	it('tries again a minute after a refresh that failed', async () => {
		const { engine, lookup, onStatus } = await loadingEngine(false, livePlayback())
		lookup.mockClear()
		failNextLoad()
		vi.advanceTimersByTime(6 * HOUR_MS - 5 * 60_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(1)
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(engine.loading).toBe(true)

		vi.advanceTimersByTime(60_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(2)
		expect(onStatus).toHaveBeenLastCalledWith('ready')
	})
})

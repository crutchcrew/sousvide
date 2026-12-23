import { describe, expect, it, spyOn } from 'bun:test'

import { Logger, LogLevel } from 'googlevideo/utils'

import { playbackFactory } from '../../tests/factories/playback'
import { loadingEngine, pending, setupEngineTests } from './engine-test-harness'

describe('player engine logging', () => {
	setupEngineTests()

	it('keeps googlevideo to errors once the engine loads', () => {
		expect(Logger.getInstance().getLogLevels()).toEqual(new Set([LogLevel.ERROR]))
	})

	it('shows a readable message for an unexpected error and logs the original', async () => {
		const playback = playbackFactory.build()
		const { engine, lookup, player, onError } = await loadingEngine(false, playback)
		const crash = new TypeError("null is not an object (evaluating 'c.video')")
		const load = spyOn(player, 'load').mockRejectedValue(crash)

		const log = spyOn(console, 'error').mockImplementation(() => {
			// The crash is expected.
		})

		pending.push(() => {
			load.mockRestore()
			log.mockRestore()
		})
		lookup.mockResolvedValueOnce(playback)
		await engine.switchProtocol('hls')

		expect(onError.mock.calls).toEqual([['Playback failed']])
		expect(log).toHaveBeenCalledWith('[player]', crash)
	})
})

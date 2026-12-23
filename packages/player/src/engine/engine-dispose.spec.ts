import { beforeAll, describe, expect, it, spyOn } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { fakeBackend } from './engine-backend-test-harness'
import { loadingEngine, setupEngineTests, shaka } from './engine-test-harness'

/* The next video's engine takes over the same element. */
describe('player engine disposal', () => {
	// Before the harness imports the engine, which reads it once.
	beforeAll(() => {
		Object.defineProperty(navigator, 'vendor', {
			configurable: true,
			value: 'Apple Computer, Inc.',
		})
	})
	setupEngineTests()

	it('gives the element back when disposed while still attaching', async () => {
		const { Player } = await import('./engine')
		const attached = Promise.withResolvers<null>()
		const attach = spyOn(shaka.Player.prototype, 'attach').mockReturnValueOnce(attached.promise)
		const destroy = spyOn(shaka.Player.prototype, 'destroy')
		const engine = new Player(document.createElement('video'), fakeBackend())
		const loading = engine.load('abcdefghijk')
		const disposed = engine.dispose()

		expect(attach).toHaveBeenCalledTimes(1)
		await Promise.resolve()
		expect(destroy).not.toHaveBeenCalled()

		attached.resolve(null)
		await Promise.all([loading, disposed])
		expect(destroy).toHaveBeenCalledTimes(1)
		destroy.mockRestore()
	})

	it('unloads the stream a receiver was playing', async () => {
		const { engine, video, finishLoad } = await loadingEngine()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		await finishLoad(playbackFactory.build({ airplay: { url: 'http://localhost/master.m3u8' } }))
		expect(video.getAttribute('src')).toBe('http://localhost/master.m3u8')
		const unloaded = spyOn(video, 'load')

		await engine.dispose()

		expect(video.hasAttribute('src')).toBe(false)
		expect(unloaded).toHaveBeenCalledTimes(1)
	})
})

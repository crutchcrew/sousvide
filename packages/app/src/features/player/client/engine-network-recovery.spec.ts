import { beforeEach, describe, expect, it, vi } from 'bun:test'

import { playbackFactory } from '#tests/factories/playback'

import { setupEngineTests, shaka } from './engine-test-harness'
import { settleFetch, watchResponse } from './engine-ticket-test-harness'
import { expiringEngine } from './engine-url-expiry-test-harness'

describe('player network recovery', () => {
	setupEngineTests()
	beforeEach(() => vi.useFakeTimers())

	it('restores variant disabling after SABR', async () => {
		const playback = playbackFactory.build({ mode: 'sabr', protocol: 'sabr', sources: ['sabr'] })
		const { engine, player, fetchPlayback } = await expiringEngine(playback)
		expect(player.getConfiguration().streaming.maxDisabledTime).toBe(0)
		fetchPlayback.mockResolvedValue(watchResponse({ playback: playbackFactory.build() }))
		await engine.switchProtocol('dash')
		expect(player.getConfiguration().streaming.maxDisabledTime).toBe(
			shaka.util.PlayerConfiguration.createDefault().streaming.maxDisabledTime,
		)
	})

	it.each(['event', 'callback'])(
		'recovers a paused video through %s, with a cooldown',
		async (path) => {
			const { video, player, fetchPlayback, load, play } = await expiringEngine()
			video.currentTime = 42
			Object.defineProperty(video, 'paused', { value: true })

			function fail() {
				const error = new shaka.util.Error(
					shaka.util.Error.Severity.CRITICAL,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.HTTP_ERROR,
					'/player/proxy/videoplayback',
				)

				if (path === 'event') {
					player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
					vi.advanceTimersByTime(0)
				} else {
					player.getConfiguration().streaming.failureCallback(error)
				}
			}

			fail()
			fetchPlayback.mockRejectedValueOnce(new Error('offline'))
			globalThis.dispatchEvent(new Event('online'))
			await settleFetch()
			expect(load).not.toHaveBeenCalled()
			fetchPlayback.mockResolvedValueOnce(new Response('ok'))
			globalThis.dispatchEvent(new Event('online'))
			globalThis.dispatchEvent(new Event('online'))
			await settleFetch()
			expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
			expect(play).not.toHaveBeenCalled()
			fail()
			globalThis.dispatchEvent(new Event('online'))
			await settleFetch()
			expect(load).toHaveBeenCalledTimes(1)
		},
	)

	it('retries a playback lookup that failed after the probe', async () => {
		const { video, player, fetchPlayback, load } = await expiringEngine()
		video.currentTime = 42
		Object.defineProperty(video, 'paused', { configurable: true, value: true })
		player
			.getConfiguration()
			.streaming.failureCallback(
				new shaka.util.Error(
					shaka.util.Error.Severity.CRITICAL,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.HTTP_ERROR,
				),
			)
		fetchPlayback
			.mockResolvedValueOnce(new Response('ok'))
			.mockResolvedValueOnce(new Response(null, { status: 502 }))
		globalThis.dispatchEvent(new Event('online'))
		await settleFetch()
		expect(load).not.toHaveBeenCalled()

		vi.advanceTimersByTime(2000)
		await settleFetch()
		expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
	})

	it('drops recovery once playback resumes on its own', async () => {
		const { video, player, fetchPlayback, load } = await expiringEngine()
		player
			.getConfiguration()
			.streaming.failureCallback(
				new shaka.util.Error(
					shaka.util.Error.Severity.CRITICAL,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.HTTP_ERROR,
				),
			)
		video.dispatchEvent(new Event('playing'))
		fetchPlayback.mockClear()
		globalThis.dispatchEvent(new Event('online'))
		vi.advanceTimersByTime(30_000)
		await settleFetch()
		expect(fetchPlayback.mock.calls.some(([url]) => url === '/healthz')).toBe(false)
		expect(load).not.toHaveBeenCalled()
	})

	it.each(['load', 'dispose'])('ignores a successful stale probe after %s', async (action) => {
		const { engine, player, fetchPlayback, load } = await expiringEngine()
		player
			.getConfiguration()
			.streaming.failureCallback(
				new shaka.util.Error(
					shaka.util.Error.Severity.CRITICAL,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.TIMEOUT,
				),
			)
		const probe = Promise.withResolvers<Response>()
		fetchPlayback.mockReturnValueOnce(probe.promise)
		vi.advanceTimersByTime(30_000)

		await (action === 'load' ? engine.load('lmnopqrstuv') : engine.dispose())

		load.mockClear()
		probe.resolve(new Response('ok'))
		await settleFetch()
		expect(load).not.toHaveBeenCalled()
	})

	it.each([false, true])('ignores HTTP status errors and live=%s', async (live) => {
		const { player, fetchPlayback } = await expiringEngine(
			playbackFactory.build(live ? { mode: 'live', durationSecs: null } : {}),
		)

		if (live) {
			player
				.getConfiguration()
				.streaming.failureCallback(
					new shaka.util.Error(
						shaka.util.Error.Severity.CRITICAL,
						shaka.util.Error.Category.NETWORK,
						shaka.util.Error.Code.HTTP_ERROR,
					),
				)
		} else {
			player
				.getConfiguration()
				.streaming.failureCallback(
					new shaka.util.Error(
						shaka.util.Error.Severity.CRITICAL,
						shaka.util.Error.Category.NETWORK,
						shaka.util.Error.Code.BAD_HTTP_STATUS,
						'/player/proxy/videoplayback',
						500,
					),
				)
		}

		globalThis.dispatchEvent(new Event('online'))
		await settleFetch()
		expect(fetchPlayback.mock.calls.some(([url]) => url === '/healthz')).toBe(false)
	})
})

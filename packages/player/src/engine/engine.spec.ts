import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { Factory } from 'fishery'

import { playbackFactory } from '../../tests/factories/playback'
import { playerTrackFactory } from '../../tests/factories/player-track'
import type { Playback } from '../playback'
import { PlaybackDiagnostics } from './diagnostics'
import { fakeBackend } from './engine-backend-test-harness'
import { loadingEngine, pending, setTracks, setupEngineTests, shaka } from './engine-test-harness'

const livePlaybackFactory = Factory.define<Playback>(() => ({
	videoId: 'abcdefghijk',
	mode: 'live',
	protocol: 'dash',
	sources: ['dash'],
	manifest: {
		kind: 'url',
		url: 'https://manifest.googlevideo.com/api/manifest/dash/expire/1794099600/id/abcdefghijk.1/',
		format: 'dash',
	},
	durationSecs: null,
	live: null,
	drm: null,
	airplay: null,
	sabr: null,
	poToken: null,
	poTokenMinted: false,
	progressive: null,
}))

function availableTracks(player: InstanceType<typeof shaka.Player>) {
	setTracks(playerTrackFactory.buildList(1))
	player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
}

describe('player engine', () => {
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

	describe('live URL expiry', () => {
		beforeEach(() => {
			vi.useFakeTimers()
			setSystemTime(1_794_078_000 * 1000)
		})

		afterEach(() => setSystemTime())

		it.each([
			'https://manifest.googlevideo.com/api/manifest/dash/expire/1794099600/id/abcdefghijk.1/',
			'https://manifest.googlevideo.com/api/manifest/dash?expire=1794099600',
		])('refreshes five minutes before the six-hour expiry in %s', async (url) => {
			const playback = livePlaybackFactory.build({ manifest: { kind: 'url', url, format: 'dash' } })
			const { lookup } = await loadingEngine(false, playback)
			lookup.mockClear()
			vi.advanceTimersByTime(6 * 60 * 60_000 - 5 * 60_000 - 1)
			expect(lookup).not.toHaveBeenCalled()
			vi.advanceTimersByTime(1)
			await Promise.resolve()
			expect(lookup).toHaveBeenCalledTimes(1)
		})

		it.each([
			'',
			'?expire=invalid',
			'?expire=1794099600.5',
			'?expire=9007199254740992',
			'?expire=1794078000',
		])('skips a missing, invalid or past refresh time in %s', async (suffix) => {
			const playback = livePlaybackFactory.build({
				manifest: {
					kind: 'url',
					url: `https://manifest.googlevideo.com/api/manifest/dash${suffix}`,
					format: 'dash',
				},
			})

			const { lookup } = await loadingEngine(false, playback)
			lookup.mockClear()
			vi.advanceTimersByTime(6 * 60 * 60_000)
			await Promise.resolve()
			expect(lookup).not.toHaveBeenCalled()
		})

		it.each(['load', 'dispose'])('cancels the scheduled refresh on %s', async (action) => {
			const { engine, lookup } = await loadingEngine(false, livePlaybackFactory.build())

			if (action === 'dispose') {
				await engine.dispose()
			} else {
				const playback = livePlaybackFactory.build({
					manifest: {
						kind: 'url',
						url: 'https://manifest.googlevideo.com/api/manifest/dash',
						format: 'dash',
					},
				})

				lookup.mockResolvedValue(playback)
				await engine.load('lmnopqrstuv')
			}

			lookup.mockClear()
			vi.advanceTimersByTime(6 * 60 * 60_000)
			await Promise.resolve()
			expect(lookup).not.toHaveBeenCalled()
		})

		it.each([403, 503])('recovers a manifest %s after its outage window', async (status) => {
			const { player, lookup } = await loadingEngine(false, livePlaybackFactory.build())
			const now = spyOn(performance, 'now').mockReturnValue(0)
			pending.push(() => {
				now.mockRestore()
			})

			const error = new shaka.util.Error(
				shaka.util.Error.Severity.RECOVERABLE,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.BAD_HTTP_STATUS,
				'/player/proxy/api/manifest/dash/expire/1794099600/',
				status,
			)

			function fail() {
				player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
			}

			lookup.mockClear()
			fail()

			if (status === 503) {
				now.mockReturnValue(29_999)
				fail()
				await Promise.resolve()
				expect(lookup).not.toHaveBeenCalled()
				now.mockReturnValue(30_000)
				fail()
			}

			await Promise.resolve()
			expect(lookup).toHaveBeenCalledTimes(1)
		})
	})

	describe('without Uint8Array.prototype.toBase64 (Safari before 18.2)', () => {
		const toBase64 = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')

		beforeEach(() => {
			Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
		})

		afterEach(() => {
			if (toBase64) {
				// oxlint-disable-next-line eslint/no-extend-native -- Puts back the native method the spec removed.
				Object.defineProperty(Uint8Array.prototype, 'toBase64', toBase64)
			}
		})

		it('loads a video and the next one', async () => {
			const { engine, lookup } = await loadingEngine(false, playbackFactory.build())
			lookup.mockClear()
			lookup.mockResolvedValueOnce(playbackFactory.build())
			await engine.load('lmnopqrstuv')
			expect(lookup).toHaveBeenCalledTimes(1)
		})
	})

	it('configures Shaka without a config warning', async () => {
		const warn = spyOn(console, 'warn').mockImplementation(() => {
			// Collected for the assertion below.
		})

		try {
			await loadingEngine(false, playbackFactory.build())

			const configWarnings = warn.mock.calls
				.flat()
				.filter((part) => /config|Unexpected number of arguments/u.test(`${part}`))

			expect(configWarnings).toEqual([])
		} finally {
			warn.mockRestore()
		}
	})

	it('publishes quality levels on streaming before trackschanged', async () => {
		const { engine, player, onQualityLevels, onTracks } = await loadingEngine()
		availableTracks(player)
		expect(engine.qualityLevels()).toEqual([{ height: 720, fps: 30, active: true }])
		expect(onQualityLevels).toHaveBeenCalledTimes(1)
		expect(onTracks).toHaveBeenCalledTimes(1)
	})

	it('records quality levels only when the payload changes and again on a new load', async () => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture diagnostic events without queuing uploads.
		})

		try {
			const { engine, player, onQualityLevels } = await loadingEngine(true)
			setTracks(playerTrackFactory.buildList(1))
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
			expect(record.mock.calls.filter(([type]) => type === 'quality-levels')).toHaveLength(1)
			expect(onQualityLevels).toHaveBeenCalledTimes(4)
			setTracks([playerTrackFactory.build(), playerTrackFactory.build({ height: 1080 })])
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			expect(record.mock.calls.filter(([type]) => type === 'quality-levels')).toHaveLength(2)

			const loading = engine.load('lmnopqrstuv')
			pending.push(async () => {
				await loading
			})
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			expect(record.mock.calls.filter(([type]) => type === 'quality-levels')).toHaveLength(3)
		} finally {
			record.mockRestore()
		}
	})

	it('playing heals an empty quality list once per load', async () => {
		const { engine, player, video, onQualityLevels } = await loadingEngine()
		setTracks(playerTrackFactory.buildList(1, { height: null }))
		player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
		expect(engine.qualityLevels()).toEqual([])
		setTracks(playerTrackFactory.buildList(1, { height: 1080 }))
		video.dispatchEvent(new Event('playing'))
		expect(engine.qualityLevels()).toMatchObject([{ height: 1080, active: true }])
		video.dispatchEvent(new Event('playing'))
		expect(onQualityLevels).toHaveBeenCalledTimes(2)
	})

	it('adaptation updates the active level', async () => {
		const { engine, player, onTracks } = await loadingEngine()
		availableTracks(player)
		setTracks([
			playerTrackFactory.build({ active: false }),
			playerTrackFactory.build({ height: 1080 }),
		])
		player.dispatchEvent(new shaka.util.FakeEvent('adaptation'))
		expect(engine.qualityLevels()).toEqual([
			{ height: 720, fps: 30, active: false },
			{ height: 1080, fps: 30, active: true },
		])
		expect(onTracks).toHaveBeenCalledTimes(2)
	})

	it('remote disconnect refreshes tracks after playing recovery has run', async () => {
		const { engine, player, video, remote, onTracks } = await loadingEngine()
		setTracks(playerTrackFactory.buildList(1, { height: null }))
		player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
		video.dispatchEvent(new Event('playing'))
		setTracks(playerTrackFactory.buildList(1))
		remote.dispatchEvent(new Event('disconnect'))
		expect(engine.qualityLevels()).toEqual([{ height: 720, fps: 30, active: true }])
		expect(onTracks).toHaveBeenCalledTimes(2)
	})

	it('a new load can heal again after the previous load used its recovery', async () => {
		const { engine, player, video, onQualityLevels } = await loadingEngine()
		video.dispatchEvent(new Event('playing'))
		const loading = engine.load('lmnopqrstuv')
		pending.push(async () => {
			await loading
		})
		setTracks(playerTrackFactory.buildList(1, { height: null }))
		player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
		setTracks(playerTrackFactory.buildList(1))
		video.dispatchEvent(new Event('playing'))
		expect(engine.qualityLevels()).toEqual([{ height: 720, fps: 30, active: true }])
		expect(onQualityLevels).toHaveBeenCalledTimes(2)
	})
})

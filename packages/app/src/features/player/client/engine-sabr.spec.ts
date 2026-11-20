import { describe, expect, it, spyOn } from 'bun:test'

import { playerTrackFactory } from '#tests/factories/player-track'

import { PlaybackDiagnostics } from './diagnostics'
import {
	attestationFailure,
	attestationFallback,
	attestationInterruptedLoad,
	attestationLoadFailure,
	attestationReplacementFailure,
	attestationSupersededFailure,
} from './engine-sabr-attestation-test-harness'
import {
	attachedRemoteSettings,
	fetchSpy,
	pending,
	sabrEngine,
	settleReload,
	shaka,
	shakaRemote,
	tracksSpy,
} from './engine-sabr-test-harness'
import { createRecoverableError } from './shaka-utils'

describe('player engine SABR', () => {
	it.each([true, false])(
		'attestation stalls fall back to DASH once at the current position (paused: %s)',
		attestationFallback,
	)

	it.each(['event', 'failure'])(
		'preserves the attestation error after Shaka unload emits buffering=false via %s',
		attestationFailure,
	)

	it.each(['dispose', 'load'])(
		'does not publish a terminal attestation error when %s supersedes unload',
		attestationSupersededFailure,
	)

	it('attestation stalls rejected by the manifest load fall back to DASH', attestationLoadFailure)

	it(
		'ignores attestation events during load and handles its final rejection',
		attestationInterruptedLoad,
	)

	it('stops a replacement SABR session after a second stall', attestationReplacementFailure)

	it('concurrent session reloads share one fetch and clear old SABR state on success', async () => {
		const { sabr, callback } = await sabrEngine()
		const states = [new Map([[1, 'context']]), new Set([1]), new Map([[1, 'format']])]

		for (const [index, key] of [
			'sabrContexts',
			'activeSabrContextTypes',
			'initializedFormats',
		].entries()) {
			Reflect.set(sabr, key, states[index])
		}

		Reflect.set(sabr, 'lastPlaybackCookie', { field1: 1 })
		const response = Promise.withResolvers<Response>()
		fetchSpy.mockClear()
		fetchSpy.mockReturnValue(response.promise)
		const reloads = [callback({}), callback({}), callback({})]
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(states.map((state) => state.size)).toEqual([1, 1, 1])
		response.resolve(
			Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
		)
		await Promise.all(reloads)
		expect(states.map((state) => state.size)).toEqual([0, 0, 0])
		expect(sabr).toHaveProperty('lastPlaybackCookie')

		fetchSpy.mockResolvedValueOnce(
			Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
		)
		await callback({})
		expect(fetchSpy).toHaveBeenCalledTimes(2)
	})

	it('enforcement errors reload once until the viewer starts a new load', async () => {
		const { engine, player, onError } = await sabrEngine()

		function failure() {
			const inner = createRecoverableError('Server streaming error', {
				error: { sabrError: { type: 'sabr.media_serving_enforcement_id_error' } },
			})

			const error = new shaka.util.Error(
				shaka.util.Error.Severity.CRITICAL,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.HTTP_ERROR,
				'https://example.googlevideo.com/videoplayback',
				inner,
			)

			player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
			player.getConfiguration().streaming.failureCallback(error)
		}

		fetchSpy.mockClear()
		failure()
		await settleReload()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		failure()
		await settleReload()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(onError).toHaveBeenCalledTimes(1)
		await engine.load('lmnopqrstuv')
		fetchSpy.mockClear()
		failure()
		await settleReload()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})

	it.each([
		{ ranges: [[0, 30]], currentTime: 20 },
		{ ranges: [[0, 150]], currentTime: 20 },
		{
			ranges: [
				[0, 5],
				[10, 30],
			],
			currentTime: 20,
		},
	])(
		'streaming failures retry silently with buffered playback: %j',
		async ({ ranges, currentTime }) => {
			const { player, onError, video } = await sabrEngine()
			video.currentTime = currentTime
			Object.defineProperty(video, 'buffered', {
				value: {
					length: ranges.length,
					start: (index: number) => ranges[index][0],
					end: (index: number) => ranges[index][1],
				},
			})
			const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)

			pending.push(() => {
				retry.mockRestore()
			})

			const error = new shaka.util.Error(
				shaka.util.Error.Severity.CRITICAL,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.HTTP_ERROR,
				'https://example.googlevideo.com/videoplayback',
			)

			player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
			player.getConfiguration().streaming.failureCallback(error)
			await settleReload()
			expect(retry).not.toHaveBeenCalled()
			expect(onError).not.toHaveBeenCalled()
		},
	)

	it.each([
		{ ranges: [], currentTime: 20 },
		{ ranges: [[0, 29.9]], currentTime: 20 },
		{
			ranges: [
				[0, 5],
				[30, 150],
			],
			currentTime: 20,
		},
		{ ranges: [[0, 20]], currentTime: 20 },
	])(
		'streaming failures report without retrying paused playback with too little buffer: %j',
		async ({ ranges, currentTime }) => {
			const { player, onError, video } = await sabrEngine()
			video.currentTime = currentTime
			Object.defineProperty(video, 'buffered', {
				value: {
					length: ranges.length,
					start: (index: number) => ranges[index][0],
					end: (index: number) => ranges[index][1],
				},
			})
			const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)

			pending.push(() => {
				retry.mockRestore()
			})

			const error = new shaka.util.Error(
				shaka.util.Error.Severity.CRITICAL,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.HTTP_ERROR,
				'https://example.googlevideo.com/videoplayback',
			)

			player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
			player.getConfiguration().streaming.failureCallback(error)
			await settleReload()
			expect(retry).not.toHaveBeenCalled()
			expect(onError).toHaveBeenCalledTimes(1)
			expect(onError).toHaveBeenCalledWith('Playback failed (Shaka 1002)')
		},
	)

	it('iPhone disables remote playback before attach and every MediaSource load', async () => {
		const { engine, loadSettings } = await sabrEngine()
		await engine.load('lmnopqrstuv')
		expect(attachedRemoteSettings.at(-1)).toBe(true)
		expect(loadSettings).toEqual([true, true])
	})

	it('Shaka exposes its device remote method and honours the disabled flag across loads', async () => {
		const { video, engine } = await sabrEngine()
		expect(shaka).toHaveProperty('device.DeviceFactory.getDevice')

		expect(shakaRemote(video)).toBeNull()
		video.disableRemotePlayback = false
		expect(shakaRemote(video)).toBe(video.remote)
		await engine.load('lmnopqrstuv')
		expect(shakaRemote(video)).toBeNull()
	})

	it('a remembered connecting route keeps local playback and quality levels', async () => {
		const { engine, player, video, remote } = await sabrEngine()

		const tracks = [
			playerTrackFactory.build({ height: 360 }),
			playerTrackFactory.build({ height: 720 }),
		]

		tracksSpy.mockImplementation(() => (player.isRemotePlayback() ? [] : tracks))
		player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
		expect(engine.qualityLevels().map(({ height }) => height)).toEqual([360, 720])

		remote.dispatchEvent(new Event('connecting'))
		player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
		expect(player.isRemotePlayback()).toBe(false)
		expect(engine.qualityLevels().map(({ height }) => height)).toEqual([360, 720])
		video.disableRemotePlayback = false
		expect(player.isRemotePlayback()).toBe(true)
	})

	it('diagnostics record remote transitions and enforcement recovery', async () => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture opt-in events without scheduling an upload.
		})

		pending.push(() => {
			record.mockRestore()
		})
		const { remote, player, video } = await sabrEngine(true)
		video.currentTime = 12
		Object.defineProperty(video, 'webkitWirelessVideoPlaybackDisabled', { value: false })
		video.append(document.createElement('source'))

		for (const event of ['connecting', 'connect', 'disconnect']) {
			remote.dispatchEvent(new Event(event))
		}

		const error = createRecoverableError('Server streaming error', {
			error: { sabrError: { type: 'sabr.media_serving_enforcement_id_error' } },
		})

		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		await settleReload()

		const fields = {
			disableRemotePlayback: true,
			wirelessDisabled: false,
			wireless: false,
			sources: 1,
			currentTime: 12,
			paused: false,
		}

		expect(record.mock.calls.filter(([type]) => type === 'remote-state')).toMatchObject([
			['remote-state', { remoteState: 'connecting', ...fields }],
			['remote-state', { remoteState: 'connecting', ...fields }],
			['remote-state', { remoteState: 'connecting', ...fields }],
		])
		expect(record).toHaveBeenCalledWith('recovery', { action: 'sabr-enforcement-reload' })
	})

	it('failed session reload preserves state and permits another attempt', async () => {
		const { sabr, callback } = await sabrEngine()
		const contexts = new Map([[1, 'context']])
		Reflect.set(sabr, 'sabrContexts', contexts)
		fetchSpy.mockResolvedValueOnce(new Response('', { status: 500 }))
		const failed = await Promise.allSettled([callback({}), callback({})])
		expect(failed.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
		expect(contexts.size).toBe(1)
		fetchSpy.mockResolvedValueOnce(
			Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
		)
		await callback({})
		expect(contexts.size).toBe(0)
	})
})

import { expect, mock, spyOn } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'

import { watchDocumentFactory } from '#tests/factories/watch-document'

import { PlaybackDiagnostics } from './diagnostics'
import {
	fetchSpy,
	pending,
	playbackFactory,
	sabrEngine,
	settleReload,
	shaka,
} from './engine-sabr-test-harness'
import { createRecoverableError } from './shaka-utils'

function attestationStallError(): Shaka.util.Error {
	const inner = createRecoverableError('Empty response with no redirect information', {
		sabrAttestationStall: true,
	})

	inner.severity = shaka.util.Error.Severity.CRITICAL

	return new shaka.util.Error(
		shaka.util.Error.Severity.CRITICAL,
		shaka.util.Error.Category.NETWORK,
		shaka.util.Error.Code.HTTP_ERROR,
		'https://example.googlevideo.com/videoplayback',
		inner,
	)
}

export async function attestationFallback(paused: boolean): Promise<void> {
	const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
		// Capture recovery without scheduling uploads.
	})

	pending.push(() => {
		record.mockRestore()
	})

	const { player, video, onError } = await sabrEngine(
		true,
		playbackFactory.build({ sources: ['sabr', 'dash'] }),
	)

	video.currentTime = 42
	Object.defineProperty(video, 'paused', { value: paused })

	const load = spyOn(player, 'load')
	const play = spyOn(video, 'play')
	const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)

	pending.push(() => {
		play.mockRestore()
		retry.mockRestore()
	})
	fetchSpy.mockClear()
	load.mockClear()
	fetchSpy.mockResolvedValue(
		Response.json({
			...watchDocumentFactory.build(),
			playback: playbackFactory.build({ mode: 'direct', protocol: 'dash', sabr: null }),
		}),
	)

	const error = attestationStallError()
	player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
	player.getConfiguration().streaming.failureCallback(error)
	// A distinct error can arrive while the fallback playback is still being fetched.
	player.getConfiguration().streaming.failureCallback(attestationStallError())
	await settleReload()
	expect(fetchSpy).toHaveBeenCalledTimes(1)
	expect(fetchSpy).toHaveBeenNthCalledWith(
		1,
		'/api/watch/abcdefghijk?parts=playback&protocol=dash',
		expect.any(Object),
	)
	expect(load.mock.calls).toMatchObject([[expect.any(String), 42]])
	expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
	expect(record).toHaveBeenCalledWith('recovery', { action: 'sabr-attestation-fallback' })
	expect(onError).not.toHaveBeenCalled()
	expect(retry).not.toHaveBeenCalled()
}

export async function attestationFailure(entry: string): Promise<void> {
	const { player, onError, onStatus } = await sabrEngine()

	const buffering = mock(() => {
		expect(player.isBuffering()).toBe(false)
	})

	player.addEventListener('buffering', buffering)
	const unload = spyOn(player, 'unload')
	const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)

	pending.push(() => {
		retry.mockRestore()
	})
	unload.mockClear()
	fetchSpy.mockClear()

	const error = attestationStallError()

	if (entry === 'event') {
		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
	}

	player.getConfiguration().streaming.failureCallback(error)
	await settleReload()
	expect(onError).toHaveBeenCalledTimes(1)
	expect(onError).toHaveBeenCalledWith(
		"YouTube stopped this stream because the server couldn't verify itself. Try again later.",
	)
	expect(onStatus).toHaveBeenLastCalledWith('error')
	expect(buffering).toHaveBeenCalledTimes(1)
	expect(unload).toHaveBeenCalledTimes(1)
	expect(retry).not.toHaveBeenCalled()
	expect(fetchSpy).not.toHaveBeenCalled()
}

export async function attestationLoadFailure(): Promise<void> {
	const { engine, player, onError } = await sabrEngine(
		false,
		playbackFactory.build({ sources: ['sabr', 'dash'] }),
	)

	const load = spyOn(player, 'load').mockRejectedValueOnce(attestationStallError())

	load.mockClear()
	fetchSpy.mockClear()
	fetchSpy.mockResolvedValueOnce(
		Response.json({
			...watchDocumentFactory.build(),
			playback: playbackFactory.build({ sources: ['sabr', 'dash'] }),
		}),
	)
	fetchSpy.mockResolvedValueOnce(
		Response.json({
			...watchDocumentFactory.build(),
			playback: playbackFactory.build({ mode: 'direct', protocol: 'dash', sabr: null }),
		}),
	)
	await engine.load('abcdefghijk')
	await settleReload()
	expect(fetchSpy).toHaveBeenCalledTimes(2)
	expect(fetchSpy).toHaveBeenNthCalledWith(
		2,
		'/api/watch/abcdefghijk?parts=playback&protocol=dash',
		expect.any(Object),
	)
	expect(load).toHaveBeenCalledTimes(2)
	expect(onError).not.toHaveBeenCalled()
}

export async function attestationInterruptedLoad(): Promise<void> {
	const { engine, player, onError, onStatus } = await sabrEngine()
	spyOn(player, 'load').mockImplementationOnce(async () => {
		const error = attestationStallError()
		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		await Promise.resolve()
		expect(onError).not.toHaveBeenCalled()
		throw error
	})
	await engine.load('abcdefghijk')
	await settleReload()
	expect(onError).toHaveBeenCalledTimes(1)
	expect(onError).toHaveBeenCalledWith(
		"YouTube stopped this stream because the server couldn't verify itself. Try again later.",
	)
	expect(onStatus).toHaveBeenLastCalledWith('error')
}

export async function attestationReplacementFailure(): Promise<void> {
	const { player, onError, onStatus } = await sabrEngine(
		false,
		playbackFactory.build({ sources: ['sabr', 'dash'] }),
	)

	const unload = spyOn(player, 'unload')
	const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)
	pending.push(() => {
		retry.mockRestore()
	})
	fetchSpy.mockClear()
	player.getConfiguration().streaming.failureCallback(attestationStallError())
	await settleReload()
	expect(fetchSpy).toHaveBeenCalledTimes(1)
	unload.mockClear()
	const error = attestationStallError()
	player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
	player.getConfiguration().streaming.failureCallback(error)
	await settleReload()
	expect(onError).toHaveBeenCalledTimes(1)
	expect(onError).toHaveBeenCalledWith(
		"YouTube stopped this stream because the server couldn't verify itself. Try again later.",
	)
	expect(onStatus).toHaveBeenLastCalledWith('error')
	expect(unload).toHaveBeenCalledTimes(1)
	expect(fetchSpy).toHaveBeenCalledTimes(1)
	expect(retry).not.toHaveBeenCalled()
}

export async function attestationSupersededFailure(action: string): Promise<void> {
	const { engine, player, onError, onStatus } = await sabrEngine()
	const unloading = Promise.withResolvers<boolean>()
	const finish = Promise.withResolvers<boolean>()
	const unloadPlayer = player.unload.bind(player)

	const unload = spyOn(player, 'unload').mockImplementationOnce(async () => {
		await unloadPlayer()
		unloading.resolve(true)
		await finish.promise
	})

	pending.push(() => {
		unload.mockRestore()
	})
	player.getConfiguration().streaming.failureCallback(attestationStallError())
	await unloading.promise
	const replacement = action === 'dispose' ? engine.dispose() : engine.load('lmnopqrstuv')
	finish.resolve(true)
	await replacement
	await settleReload()
	expect(onError).not.toHaveBeenCalled()
	expect(onStatus).not.toHaveBeenCalledWith('error')
}

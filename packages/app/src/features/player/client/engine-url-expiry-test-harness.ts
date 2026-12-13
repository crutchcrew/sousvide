import { spyOn, vi, type Mock } from 'bun:test'

import { expiringVod, loadingEngine, pending, shaka } from './engine-test-harness'
import { settleFetch, watchResponse } from './engine-ticket-test-harness'

export const VOD_SEGMENT = '/player/proxy/videoplayback?id=video'

interface ExpiringEngine extends Awaited<ReturnType<typeof loadingEngine>> {
	load: Mock<InstanceType<typeof shaka.Player>['load']>
	play: Mock<HTMLVideoElement['play']>
	fail: (path?: string, emitErrorEvent?: boolean) => void
	resume: () => void
}

export async function expiringEngine(
	playback = expiringVod(),
	diagnosticsEnabled = false,
): Promise<ExpiringEngine> {
	const loaded = await loadingEngine(diagnosticsEnabled, playback)
	const { player, video, fetchPlayback } = loaded
	const { failureCallback } = player.getConfiguration().streaming
	const load = spyOn(player, 'load').mockClear()
	const play = spyOn(video, 'play').mockResolvedValue()

	fetchPlayback.mockClear()
	fetchPlayback.mockImplementation(
		Object.assign(async () => watchResponse({ playback }), {
			preconnect: fetch.preconnect,
		}),
	)

	pending.push(() => {
		load.mockRestore()
		play.mockRestore()
	})

	function fail(path = VOD_SEGMENT, emitErrorEvent = false) {
		const error = new shaka.util.Error(
			shaka.util.Error.Severity.CRITICAL,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.BAD_HTTP_STATUS,
			path,
			403,
		)

		if (emitErrorEvent) {
			player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		}

		failureCallback(error)
	}

	function resume() {
		Object.defineProperty(video, 'paused', { configurable: true, value: false })
		video.dispatchEvent(new Event('play'))
	}

	return { ...loaded, load, play, fail, resume }
}

export async function runUrlExpiryRetries(): Promise<void> {
	vi.advanceTimersByTime(2000)
	await settleFetch()
	vi.advanceTimersByTime(5000)
	await settleFetch()
	vi.advanceTimersByTime(15_000)
	await settleFetch()
}

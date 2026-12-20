import { describe, expect, it, spyOn } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { PlaybackDiagnostics } from './diagnostics'
import { DASH_LOOKUP, lookups } from './engine-backend-test-harness'
import { pending, setupEngineTests, settleFetch } from './engine-test-harness'
import { VOD_SEGMENT, expiringEngine, expiringVod } from './engine-url-expiry-test-harness'

function directVod() {
	return playbackFactory.build({ ...expiringVod(), sources: ['dash', 'sabr'] })
}

function sabrVod() {
	return playbackFactory.build({
		mode: 'sabr',
		protocol: 'sabr',
		sources: ['dash', 'sabr'],
		poTokenMinted: true,
		sabr: {
			streamingUrl: 'https://example.googlevideo.com/videoplayback',
			ustreamerConfig: '',
			formats: [],
			clientInfo: { osName: '', osVersion: '', clientName: 1, clientVersion: '1' },
		},
	})
}

describe('player engine direct media forbidden recovery', () => {
	setupEngineTests()

	it.each([true, false])('switches to SABR immediately with paused=%s', async (paused) => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture diagnostics without scheduling uploads.
		})

		pending.push(record.mockRestore.bind(record))

		const { video, fail, lookup, load, play, onError } = await expiringEngine(directVod(), true)
		lookup.mockResolvedValue(sabrVod())
		video.currentTime = 59.907
		Object.defineProperty(video, 'paused', { configurable: true, value: paused })
		fail(VOD_SEGMENT, true)
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr']])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([59.907])
		expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
		expect(onError).not.toHaveBeenCalled()
		expect(record).toHaveBeenCalledWith('recovery', { action: 'forbidden-sabr-reload' })
	})

	it('keeps the switch budget across same-video reloads and resets it for a new video', async () => {
		const playback = directVod()
		const { engine, fail, lookup, onError } = await expiringEngine(playback)
		lookup.mockResolvedValueOnce(sabrVod())
		fail()
		await settleFetch()

		await engine.switchProtocol('dash')
		fail()
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr'], DASH_LOOKUP, DASH_LOOKUP])
		expect(onError).not.toHaveBeenCalled()

		lookup.mockResolvedValue({ ...playback, videoId: 'lmnopqrstuv' })
		await engine.load('lmnopqrstuv')
		fail()
		await settleFetch()

		expect(lookups(lookup).slice(-2)).toEqual([
			['lmnopqrstuv', undefined],
			['lmnopqrstuv', 'sabr'],
		])
	})
})

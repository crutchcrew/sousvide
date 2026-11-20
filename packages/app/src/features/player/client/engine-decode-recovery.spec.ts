import { beforeEach, describe, expect, it } from 'bun:test'

import { PROBE_AFTER_MS, RECOVERY_MS } from './decode-recovery'
import {
	decodingEngine,
	laterWatch,
	play,
	setupDecodeTests,
	showFrames,
} from './engine-decode-test-harness'
import { readDecodeLimits, writeDecodeLimits } from './storage'

/* How the engine gives a kept decode cap back (decode-recovery.ts). */
describe('player engine at a kept decode cap', () => {
	setupDecodeTests()

	beforeEach(() => {
		writeDecodeLimits({
			caps: [{ key: 'vp9p60', height: 1440, savedAt: Date.now() }],
			strikes: [],
			probes: [],
		})
	})

	it('tries the next height after 10 smooth minutes, and keeps it after 30 s more', async () => {
		const { player, video, frames } = await decodingEngine(1080)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
		play(frames, PROBE_AFTER_MS / 2000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
		play(frames, 1)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		showFrames(video, 2160)
		play(frames, 1 + RECOVERY_MS / 2000)
		expect(readDecodeLimits()).toMatchObject({
			caps: [{ key: 'vp9p60', height: 2160 }],
			probes: [],
		})
	})

	it('raises the cap to a manual pick above it that plays 30 s without falling behind', async () => {
		const { engine, video, frames } = await decodingEngine(1080)
		engine.selectQuality({ height: 2160, fps: 60 })
		showFrames(video, 2160)
		play(frames, RECOVERY_MS / 2000)
		expect(readDecodeLimits().caps).toMatchObject([{ key: 'vp9p60', height: 1440 }])
		play(frames, 1)
		expect(readDecodeLimits().caps).toMatchObject([{ key: 'vp9p60', height: 2160 }])
	})

	it('counts a fall behind at the next height as a strike and a failed try, and keeps the cap', async () => {
		const [kept] = readDecodeLimits().caps
		const { player, video, frames } = await decodingEngine(1080)
		play(frames, 1 + PROBE_AFTER_MS / 2000)
		showFrames(video, 2160)
		play(frames, 3, 40)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
		expect(readDecodeLimits()).toMatchObject({
			caps: [kept],
			strikes: [{ key: 'vp9p60', height: 2160, struckAt: Date.now() }],
			probes: [{ key: 'vp9p60', smoothMs: 0, failures: 1, failedAt: Date.now() }],
		})
	})

	it('counts smooth time at the cap across loads toward the try', async () => {
		const { engine, player, video, frames, fetchPlayback } = await decodingEngine(1080)
		play(frames, PROBE_AFTER_MS / 4000)
		fetchPlayback.mockResolvedValueOnce(Response.json(laterWatch))
		await engine.load('lmnopqrstuv')
		video.dispatchEvent(new Event('playing'))
		play(frames, PROBE_AFTER_MS / 4000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
		play(frames, 2)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
	})

	it('tries nothing on a later load while a failed try backs off', async () => {
		writeDecodeLimits({
			caps: readDecodeLimits().caps,
			strikes: [],
			probes: [{ key: 'vp9p60', smoothMs: PROBE_AFTER_MS, failures: 1, failedAt: Date.now() }],
		})
		const { player, frames } = await decodingEngine(1080)
		play(frames, 1 + PROBE_AFTER_MS / 2000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
	})
})

import { afterEach, beforeEach, describe, expect, it, spyOn, vi, type Mock } from 'bun:test'

import { UpgradeSpliceAbrManager } from './abr-manager'
import { decodingEngine, laterWatch, play, setupDecodeTests } from './engine-decode-test-harness'
import { readDecodeLimits } from './storage'

describe('player engine when decoding falls behind', () => {
	setupDecodeTests()

	it('keeps Auto below the size on screen after two checks in a row', async () => {
		const { player, frames } = await decodingEngine()
		vi.advanceTimersByTime(2000)
		Object.assign(frames, { droppedVideoFrames: 40, totalVideoFrames: 120 })
		vi.advanceTimersByTime(2000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		Object.assign(frames, { droppedVideoFrames: 80, totalVideoFrames: 240 })
		vi.advanceTimersByTime(2000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
	})

	it('starts a later video below a size two loads fell behind at, but not after one', async () => {
		// Two players, each starting uncapped at 2160p and falling behind there.
		for (const load of ['first', 'second']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- The second load must see what the first stored.
			const { engine, player, frames } = await decodingEngine()
			expect(player.getConfiguration().abr.restrictions, load).toMatchObject({ maxHeight: 2160 })
			play(frames, 3, 40)
			expect(player.getConfiguration().abr.restrictions, load).toMatchObject({ maxHeight: 1080 })
			// oxlint-disable-next-line eslint/no-await-in-loop -- Disposed before the next load starts.
			await engine.dispose()
		}

		const { player } = await decodingEngine()
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
	})

	describe('with the ABR manager Shaka builds for a load', () => {
		let clearing: Mock<UpgradeSpliceAbrManager['clearingSwitches']>
		// The restrictions the switches cleared by `clearingSwitches` were made under.
		let clearedUnder: unknown[] = []

		beforeEach(() => {
			clearedUnder = []
			clearing = spyOn(UpgradeSpliceAbrManager.prototype, 'clearingSwitches')
		})

		afterEach(() => {
			clearing.mockRestore()
		})

		it('clears the buffer ahead for the switch a fall behind makes', async () => {
			const { player, frames } = await decodingEngine()
			player.getConfiguration().abrFactory()
			clearing.mockImplementation((change) => {
				change()
				clearedUnder.push(player.getConfiguration().abr.restrictions.maxHeight)
			})
			play(frames, 3, 40)
			expect(clearedUnder).toEqual([1080])
		})

		it('leaves it for another downgrade, such as the hidden page cap', async () => {
			const { player } = await decodingEngine()
			player.getConfiguration().abrFactory()
			Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
			document.dispatchEvent(new Event('visibilitychange'))
			vi.advanceTimersByTime(60_000)
			vi.advanceTimersByTime(0)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 480 })
			expect(clearing).not.toHaveBeenCalled()
		})
	})

	it.each(['seeking', 'ratechange', 'enterpictureinpicture'])(
		'says nothing of a check with a %s event in it',
		async (type) => {
			const { player, video, frames } = await decodingEngine()
			vi.advanceTimersByTime(2000)
			Object.assign(frames, { droppedVideoFrames: 40, totalVideoFrames: 120 })
			video.dispatchEvent(new Event(type))
			vi.advanceTimersByTime(2000)
			Object.assign(frames, { droppedVideoFrames: 80, totalVideoFrames: 240 })
			vi.advanceTimersByTime(2000)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		},
	)

	// The page stays visible: only the event, which discards the window, is under test.
	it.each(['visibilitychange', 'fullscreenchange'])(
		"says nothing of a check with the document's %s event in it",
		async (type) => {
			const { player, frames } = await decodingEngine()
			vi.advanceTimersByTime(2000)
			Object.assign(frames, { droppedVideoFrames: 40, totalVideoFrames: 120 })
			document.dispatchEvent(new Event(type))
			vi.advanceTimersByTime(2000)
			Object.assign(frames, { droppedVideoFrames: 80, totalVideoFrames: 240 })
			vi.advanceTimersByTime(2000)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		},
	)

	it('counts two falls behind of one player on two loads, and starts the third below', async () => {
		const { engine, player, video, frames, fetchPlayback } = await decodingEngine()

		fetchPlayback
			.mockResolvedValueOnce(Response.json(laterWatch))
			.mockResolvedValueOnce(Response.json(laterWatch))

		async function tripThenLoad(videoId: string) {
			play(frames, 3, 40)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
			await engine.load(videoId)
			video.dispatchEvent(new Event('playing'))
		}

		await tripThenLoad('lmnopqrstuv')
		await tripThenLoad('wxyzabcdefg')

		expect(readDecodeLimits()).toMatchObject({
			caps: [{ key: 'vp9p60', height: 1440 }],
			strikes: [],
		})
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
	})

	it('caps nothing and strikes nothing while a quality is picked by hand', async () => {
		const { engine, player, frames } = await decodingEngine()
		engine.selectQuality({ height: 2160, fps: 60 })
		play(frames, 5, 40)
		engine.selectQuality(null)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		expect(readDecodeLimits()).toEqual({ caps: [], strikes: [], probes: [] })
	})

	it('checks no frames while a load is in progress', async () => {
		const { engine, player, video, frames, fetchPlayback } = await decodingEngine()
		const answer = Promise.withResolvers<Response>()
		fetchPlayback.mockReturnValue(answer.promise)
		const loading = engine.load('lmnopqrstuv')
		play(frames, 3, 40)
		answer.resolve(Response.json(laterWatch))
		await loading
		video.dispatchEvent(new Event('playing'))
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		expect(readDecodeLimits()).toEqual({ caps: [], strikes: [], probes: [] })
	})

	it('leaves Auto alone while the frames keep up', async () => {
		const { player, frames } = await decodingEngine()
		vi.advanceTimersByTime(2000)
		Object.assign(frames, { droppedVideoFrames: 2, totalVideoFrames: 120 })
		vi.advanceTimersByTime(2000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
	})
})

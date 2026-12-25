import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { playerTrackFactory } from '../../tests/factories/player-track'
import type { Playback } from '../playback'
import { loadingEngine, pending, setTracks, setupEngineTests, shaka } from './engine-test-harness'

/* A 2.39:1 film: YouTube calls 2048x858 and 1920x804 "1080p", 1280x536 "720p". */
const widescreenTracks = [
	[2048, 858],
	[1920, 804],
	[1280, 536],
	[854, 358],
].map(([width, height]) =>
	playerTrackFactory.build({ width, height, frameRate: 24, active: height === 358 }),
)

/* A short: YouTube calls 1080x1920 "1080p" and 608x1080 "480p". */
const shortTracks = [
	[1080, 1920],
	[720, 1280],
	[608, 1080],
	[480, 854],
].map(([width, height]) =>
	playerTrackFactory.build({ width, height, frameRate: 30, active: height === 854 }),
)

const preferences = { preferred: 'auto', cellular: 'auto', minimum: '144p' }

async function streamingEngine(
	tracks: ReturnType<typeof playerTrackFactory.build>[],
	quality = preferences,
) {
	const loaded = await loadingEngine(false, undefined, quality)
	setTracks(tracks)
	loaded.player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
	loaded.player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))

	return loaded
}

describe('player engine quality', () => {
	setupEngineTests()

	it('sets the restrictions from the MPD before Shaka parses it', async () => {
		const configure = spyOn(shaka.Player.prototype, 'configure')

		pending.push(() => {
			configure.mockRestore()
		})

		const representations = widescreenTracks
			.map(({ width, height }) => `<Representation width="${width}" height="${height}"/>`)
			.join('')

		const playback: Playback = {
			videoId: 'abcdefghijk',
			mode: 'direct',
			protocol: 'dash',
			sources: ['dash'],
			manifest: {
				kind: 'mpd',
				mpd: `<MPD><Period><AdaptationSet>${representations}</AdaptationSet></Period></MPD>`,
			},
			durationSecs: 600,
			live: null,
			drm: null,
			airplay: null,
			sabr: null,
			poToken: null,
			poTokenMinted: false,
			progressive: null,
		}

		await loadingEngine(false, playback, { ...preferences, minimum: '1080p' })
		expect(configure).toHaveBeenCalledWith('abr.restrictions', { minHeight: 804, maxHeight: 804 })
	})

	it('lists the levels on streaming without configuring Shaka inside its load', async () => {
		const { engine, player } = await loadingEngine(false, undefined, preferences)
		const configure = spyOn(player, 'configure')
		pending.push(() => {
			configure.mockRestore()
		})
		setTracks(widescreenTracks)
		player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
		expect(engine.qualityLevels()).toHaveLength(3)
		expect(configure).not.toHaveBeenCalled()
	})

	it.each([
		['the new stream has', 1080, 1],
		['the new stream lacks', 1440, 0],
	])(
		'waits for a reload to finish before it re-picks a quality %s',
		async (_label, height, picks) => {
			const playback = playbackFactory.build()
			const { engine, lookup, player } = await loadingEngine(false, playback, preferences)
			setTracks([...widescreenTracks, playerTrackFactory.build({ height: 1440, frameRate: 24 })])
			player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))
			engine.selectQuality({ height, fps: 24 })

			const configure = spyOn(player, 'configure')

			const select = spyOn(player, 'selectVariantTrack').mockImplementation(() => {
				// The tracks are fakes.
			})

			// Stays -1 if the reload never gets to 'streaming'.
			let touched = -1

			// As in Shaka: 'streaming' fires inside load(), before the first variant is chosen.
			const load = spyOn(player, 'load').mockImplementation(async () => {
				setTracks(widescreenTracks)
				const before = configure.mock.calls.length + select.mock.calls.length
				player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
				touched = configure.mock.calls.length + select.mock.calls.length - before
			})

			pending.push(() => {
				for (const spy of [configure, select, load]) {
					spy.mockRestore()
				}
			})
			lookup.mockResolvedValueOnce(playback)
			await engine.switchProtocol('dash')

			expect(touched).toBe(0)
			expect(select).toHaveBeenCalledTimes(picks)
			expect(player.getConfiguration().abr.enabled).toBe(picks === 0)
		},
	)

	it('holds a quality picked during a reload until the reload is done', async () => {
		const playback = playbackFactory.build()
		const pick = { height: 1080, fps: 24 }
		const loaded = await loadingEngine(false, playback, preferences)
		const { engine, lookup, player, onQualityLevels } = loaded
		setTracks(widescreenTracks)
		player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'))

		const configure = spyOn(player, 'configure')

		const select = spyOn(player, 'selectVariantTrack').mockImplementation(() => {
			// The tracks are fakes.
		})

		// Stay -1 if the reload never gets to 'streaming'.
		let touched = -1
		let published = -1

		// The viewer picks between 'streaming' and Shaka's first variant choice.
		const load = spyOn(player, 'load').mockImplementation(async () => {
			const before = configure.mock.calls.length + select.mock.calls.length
			player.dispatchEvent(new shaka.util.FakeEvent('streaming'))
			engine.selectQuality(pick)
			touched = configure.mock.calls.length + select.mock.calls.length - before
			published = onQualityLevels.mock.calls.length
		})

		pending.push(() => {
			for (const spy of [configure, select, load]) {
				spy.mockRestore()
			}
		})
		lookup.mockResolvedValueOnce(playback)
		await engine.switchProtocol('hls')

		expect(touched).toBe(0)
		expect(select).toHaveBeenCalledTimes(1)
		expect(player.getConfiguration().abr.enabled).toBe(false)
		// The menu shows the pick at once, before the reload applies it.
		expect(onQualityLevels).toHaveBeenNthCalledWith(published, expect.anything(), pick)
		expect(onQualityLevels).toHaveBeenLastCalledWith(expect.anything(), pick)
	})

	it('lists a widescreen film by YouTube names', async () => {
		const { engine } = await streamingEngine(widescreenTracks)
		expect(engine.qualityLevels()).toEqual([
			{ height: 480, fps: 24, active: true },
			{ height: 720, fps: 24, active: false },
			{ height: 1080, fps: 24, active: false },
		])
	})

	it('caps Auto at the startup height by the short side of the tracks', async () => {
		const { player } = await streamingEngine(widescreenTracks)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 358 })
	})

	it('caps Auto at a 1080p preference without dropping a widescreen 1080p frame', async () => {
		const { player, video } = await streamingEngine(widescreenTracks, {
			...preferences,
			preferred: '1080p',
		})

		video.dispatchEvent(new Event('playing'))
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 858 })
	})

	it('caps a short at a 720p preference by its short side', async () => {
		const { player, video } = await streamingEngine(shortTracks, {
			...preferences,
			preferred: '720p',
		})

		video.dispatchEvent(new Event('playing'))
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 720 })
	})

	it('floors Auto at the best level for max, from the first variant', async () => {
		const { player } = await streamingEngine(widescreenTracks, { ...preferences, preferred: 'max' })
		expect(player.getConfiguration().abr.restrictions).toMatchObject({
			minHeight: 804,
			maxHeight: 858,
		})
	})

	it('keeps a widescreen film playable and listed under a 1080p minimum', async () => {
		const { engine, player, video } = await streamingEngine(widescreenTracks, {
			...preferences,
			minimum: '1080p',
		})

		video.dispatchEvent(new Event('playing'))
		expect(engine.qualityLevels()).toEqual([{ height: 1080, fps: 24, active: false }])
		expect(player.getConfiguration().abr.restrictions).toMatchObject({
			minHeight: 804,
			maxHeight: 858,
		})
	})

	it('picks the 1080x1920 frames of a short for a 1080p choice', async () => {
		const { engine, player } = await streamingEngine(shortTracks)

		const select = spyOn(player, 'selectVariantTrack').mockImplementation(() => {
			// The harness has no streaming engine to switch.
		})

		pending.push(() => {
			select.mockRestore()
		})
		engine.selectQuality({ height: 1080, fps: 30 })
		expect(select.mock.calls.at(0)?.[0]).toMatchObject({ width: 1080, height: 1920 })
	})

	it('leaves Auto every variant after a manual pick', async () => {
		const { engine, player } = await streamingEngine(shortTracks)

		const select = spyOn(player, 'selectVariantTrack').mockImplementation(() => {
			// The harness has no streaming engine to switch.
		})

		const configure = spyOn(player, 'configure')

		pending.push(() => {
			select.mockRestore()
			configure.mockRestore()
		})

		const { preferredVideo } = player.getConfiguration()
		engine.selectQuality({ height: 720, fps: 30 })
		expect(configure).toHaveBeenCalledWith('preferredVideo', [
			...preferredVideo,
			expect.objectContaining({ codec: '' }),
		])
		expect(configure).toHaveBeenLastCalledWith('preferredVideo', preferredVideo)
	})

	describe('on a cellular connection', () => {
		// Built per test: `EventTarget` and `Event` must come from the same (Happy DOM) realm.
		let connection = Object.assign(new EventTarget(), { type: 'cellular' })

		beforeEach(() => {
			connection = Object.assign(new EventTarget(), { type: 'cellular' })
			Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
		})

		afterEach(() => {
			Reflect.deleteProperty(navigator, 'connection')
		})

		it('caps Auto at the cellular preference, and at the other one after a move to Wi-Fi', async () => {
			const { player, video } = await streamingEngine(widescreenTracks, {
				...preferences,
				preferred: '1080p',
				cellular: '480p',
			})

			video.dispatchEvent(new Event('playing'))
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 358 })
			connection.type = 'wifi'
			connection.dispatchEvent(new Event('change'))
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 858 })
		})
	})
})

import { describe, expect, it, mock, spyOn } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'

import { playbackFactory } from '../../tests/factories/playback'
import { playerTrackFactory } from '../../tests/factories/player-track'
import type { Playback } from '../playback'
import { loadingEngine, pending, setTracks, setupEngineTests, shaka } from './engine-test-harness'

const HEIGHTS = [360, 480, 720] as const

const HLS_PLAYBACK = {
	mode: 'live',
	protocol: 'hls',
	sources: ['hls'],
	manifest: { kind: 'url', url: 'https://manifest.example/live.m3u8', format: 'hls' },
	durationSecs: null,
} satisfies Partial<Playback>

const DATE_RANGE = '#EXT-X-DATERANGE:ID="ad",START-DATE="2026-12-30T00:00:00Z",DURATION=60,X-AD="1"'

const PLAYLIST = ['#EXTM3U', DATE_RANGE, '#EXTINF:2,', '0.ts', DATE_RANGE].join('\n')

type Height = (typeof HEIGHTS)[number]

/** A video stream as Shaka's HLS parser makes it: without a segment index until its playlist is in. */
function lazyStream(open: boolean) {
	const playlist = Promise.withResolvers<boolean>()

	const stream = {
		segmentIndex: open ? {} : null,
		createSegmentIndex: mock(async () => {
			if (stream.segmentIndex === null) {
				await playlist.promise
				stream.segmentIndex = {}
			}
		}),
		closeSegmentIndex: mock(() => {
			stream.segmentIndex = null
		}),
	}

	return {
		stream,
		playlistArrives: () => {
			playlist.resolve(true)
		},
	}
}

/** An engine that plays an HLS stream at 480p; the other qualities' playlists arrive when a test says so. */
async function hlsEngine() {
	const { engine, player } = await loadingEngine(false, playbackFactory.build(HLS_PLAYBACK))

	const streams = { 360: lazyStream(false), 480: lazyStream(true), 720: lazyStream(false) }

	function play(playing: Height) {
		setTracks(
			HEIGHTS.map((height) =>
				playerTrackFactory.build({ id: height, height, active: height === playing }),
			),
		)
	}

	play(480)

	const variants = HEIGHTS.map((id) => ({ id, video: streams[id].stream, audio: null }))

	// The engine reads only the variants' streams from the manifest.
	Object.defineProperty(player, 'getManifest', { value: () => ({ variants }) })

	const selected: number[] = []
	spyOn(player, 'selectVariantTrack').mockImplementation(({ id }) => {
		selected.push(id)
	})

	function pick(height: Height) {
		engine.selectQuality({ height, fps: 30 })
	}

	return { engine, streams, play, pick, selected }
}

/** Lets a switch whose playlists are in go through. */
async function settle(): Promise<void> {
	await new Promise((resolve) => {
		setTimeout(resolve, 5)
	})
}

describe('HLS around Shaka', () => {
	setupEngineTests()

	it.each([
		[
			'drops the date ranges of an HLS playlist and nothing else',
			'hls',
			'#EXTM3U\n#EXTINF:2,\n0.ts\n',
		],
		['leaves other manifests as they are', 'dash', PLAYLIST],
	] as const)('%s', async (_label, protocol, kept) => {
		const register = spyOn(shaka.net.NetworkingEngine.prototype, 'registerResponseFilter')
		pending.push(() => {
			register.mockRestore()
		})
		await loadingEngine(false, playbackFactory.build({ ...HLS_PLAYBACK, protocol }))

		const response: Shaka.extern.Response = {
			data: new TextEncoder().encode(PLAYLIST),
			headers: {},
			originalRequest: shaka.net.NetworkingEngine.makeRequest(
				[],
				shaka.net.NetworkingEngine.defaultRetryParameters(),
			),
			originalUri: '',
			uri: '',
		}

		await Promise.all(
			register.mock.calls.map(async ([filter]) => {
				await filter(shaka.net.NetworkingEngine.RequestType.MANIFEST, response)
			}),
		)

		expect(new TextDecoder().decode(response.data)).toBe(kept)
	})

	it('switches to a picked quality only once its playlist is in', async () => {
		const { streams, pick, selected } = await hlsEngine()
		pick(720)
		await settle()
		expect(selected).toEqual([])
		streams[720].playlistArrives()
		await settle()
		expect(selected).toEqual([720])
	})

	it('switches to the last of two quick picks, and closes the playlist of the first', async () => {
		const { streams, pick, selected } = await hlsEngine()
		pick(720)
		pick(360)
		streams[720].playlistArrives()
		await settle()
		expect(streams[720].stream.closeSegmentIndex).toHaveBeenCalledTimes(1)
		streams[360].playlistArrives()
		await settle()
		expect(selected).toEqual([360])
		expect(streams[360].stream.closeSegmentIndex).not.toHaveBeenCalled()
		expect(streams[480].stream.closeSegmentIndex).not.toHaveBeenCalled()
	})

	it('waits for the playlist of the playing quality too', async () => {
		const { streams, play, pick, selected } = await hlsEngine()
		// Auto has just switched to 720p, whose playlist is still on its way.
		play(720)
		pick(480)
		await settle()
		expect(selected).toEqual([])
		streams[720].playlistArrives()
		await settle()
		expect(selected).toEqual([480])
	})

	it('drops a pick that waits when the viewer goes back to Auto', async () => {
		const { engine, streams, pick, selected } = await hlsEngine()
		pick(720)
		engine.selectQuality(null)
		streams[720].playlistArrives()
		await settle()
		expect(selected).toEqual([])
		expect(streams[720].stream.closeSegmentIndex).toHaveBeenCalledTimes(1)
	})
})

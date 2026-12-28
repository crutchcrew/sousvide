import { sleep } from 'bun'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { transcriptCueFactory, transcriptTrackFactory } from '../../tests/factories/transcript'
import { engines } from '../../tests/harness/player-dom'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import type { TranscriptCue, TranscriptTrack } from '../transcript'
import type { PlayerSpec } from './player.state'

const { PlayerState } = await import('./player.state')

const track = transcriptTrackFactory.build()

const A: PlayerSpec = {
	videoId: 'videoAAAAAA',
	type: 'video',
	title: 'A',
	poster: '/a.jpg',
	captions: [track],
	startTime: 5,
}

const B: PlayerSpec = { ...A, videoId: 'videoBBBBBB', title: 'B', poster: '/b.jpg', startTime: 7 }

/** What playback does to the element: it plays, and gets to `seconds`. */
function playTo(video: HTMLVideoElement, seconds: number) {
	video.currentTime = seconds
	// oxlint-disable-next-line eslint/no-void -- happy-dom's `play` settles at once.
	void video.play()
	video.dispatchEvent(new Event('playing'))
}

describe('PlayerState', () => {
	let unmount: (() => void) | undefined

	beforeEach(() => {
		engines.length = 0
	})

	afterEach(() => {
		unmount?.()
	})

	/* A player on a `<video>`, with every event it emits in `events`. */
	async function mounted(spec: PlayerSpec) {
		const loadCues = mock<(videoId: string, track: TranscriptTrack) => Promise<TranscriptCue[]>>()
		loadCues.mockResolvedValue([])

		const player = new PlayerState({
			backend: fakeBackend(),
			seekStep: 10,
			quality: 'auto',
			cellularQuality: 'auto',
			minimumQuality: '144p',
			loadCues,
		})

		const events: unknown[] = []

		for (const name of ['videochange', 'firstplaying', 'position', 'ended'] as const) {
			player.on(name, (event) => {
				events.push({ name, ...event })
			})
		}

		const video = document.createElement('video')
		player.load(spec)
		unmount = player.mount(video, document.createElement('div'))
		await sleep(0)

		return { player, video, events, loadCues }
	}

	it('plays A, B and A again on one element, and offers each last position under its own id', async () => {
		const { player, video, events } = await mounted(A)

		playTo(video, 40)
		// Playing again after a pause or a stall is not another first play.
		playTo(video, 41)
		player.load(B)
		await sleep(0)
		playTo(video, 9)
		player.load(A)
		await sleep(0)
		playTo(video, 3)

		expect(engines.map(({ load }) => load.mock.calls[0]?.slice(0, 2))).toEqual([
			['videoAAAAAA', 5],
			['videoBBBBBB', 7],
			['videoAAAAAA', 5],
		])
		expect(engines.map(({ dispose }) => dispose.mock.calls.length)).toEqual([1, 1, 0])
		expect(player.video).toBe(video)
		expect(events).toEqual([
			{ name: 'videochange', videoId: 'videoAAAAAA' },
			{ name: 'firstplaying', videoId: 'videoAAAAAA' },
			{ name: 'position', videoId: 'videoAAAAAA', seconds: 41, leaving: true },
			{ name: 'videochange', videoId: 'videoBBBBBB' },
			{ name: 'firstplaying', videoId: 'videoBBBBBB' },
			{ name: 'position', videoId: 'videoBBBBBB', seconds: 9, leaving: true },
			{ name: 'videochange', videoId: 'videoAAAAAA' },
			{ name: 'firstplaying', videoId: 'videoAAAAAA' },
		])
	})

	it('offers the last position once when a listener loads another video', async () => {
		const { player, video, events } = await mounted(A)
		player.on('position', ({ videoId }) => {
			if (videoId === 'videoAAAAAA') {
				player.load({ ...B, videoId: 'videoCCCCCC' })
			}
		})
		playTo(video, 40)

		player.load(B)
		await sleep(0)

		expect(player.videoId).toBe('videoCCCCCC')
		expect(events.slice(2)).toEqual([
			{ name: 'position', videoId: 'videoAAAAAA', seconds: 40, leaving: true },
			{ name: 'videochange', videoId: 'videoCCCCCC' },
		])
		expect(engines.map(({ load }) => load.mock.calls[0]?.[0])).toEqual([
			'videoAAAAAA',
			'videoCCCCCC',
		])
	})

	it('does not take an autoplay the browser blocked for a first play', async () => {
		const { player, video, events } = await mounted(A)

		// Safari's order: the element is paused again by the time `playing` arrives.
		video.pause()
		video.dispatchEvent(new Event('playing'))
		video.dispatchEvent(new Event('pause'))

		expect(player.position()).toBeNull()
		expect(events).toEqual([{ name: 'videochange', videoId: 'videoAAAAAA' }])

		playTo(video, 40)

		expect(events.at(-1)).toEqual({ name: 'firstplaying', videoId: 'videoAAAAAA' })
	})

	it('ignores a load of the video it has', async () => {
		const { player, video, events } = await mounted(A)
		playTo(video, 40)
		const before = events.length

		player.load({ ...A, title: 'Renamed' })
		await sleep(0)

		expect(engines).toHaveLength(1)
		expect(engines[0]?.dispose).not.toHaveBeenCalled()
		expect(events).toHaveLength(before)
		expect(player.currentTime).toBe(40)
	})

	it('starts the next engine once the last one let go, and takes nothing more from the old video', async () => {
		const { player, video, events } = await mounted(A)
		const release = Promise.withResolvers<null>()
		const [old] = engines
		old.dispose.mockImplementation(async () => {
			await release.promise
		})
		playTo(video, 40)

		player.load(B)
		await sleep(0)
		const before = events.length
		// What the old video still does on the element, and its engine while it unloads.
		playTo(video, 41)
		old.events.onError?.('Old error')

		expect(engines).toHaveLength(1)
		expect(events).toHaveLength(before)
		expect(player).toMatchObject({
			currentTime: 0,
			error: null,
			status: 'loading',
			poster: '/b.jpg',
		})

		release.resolve(null)
		await sleep(0)
		expect(engines).toHaveLength(2)
		expect(player.status).toBe('ready')
	})

	it('plays only the last video when a videochange listener loads another', async () => {
		const { player } = await mounted(A)
		player.on('videochange', () => {
			player.load({ ...B, videoId: 'videoCCCCCC' })
		})

		player.load(B)
		await sleep(0)

		expect(player.videoId).toBe('videoCCCCCC')
		expect(engines.map(({ load }) => load.mock.calls[0]?.[0])).toEqual([
			'videoAAAAAA',
			'videoCCCCCC',
		])
	})

	it('leaves picture-in-picture to the video an ended listener loads', async () => {
		const { player, video } = await mounted(A)

		const exit = mock(async () => {
			// Happy-dom has no picture-in-picture.
		})

		Object.assign(document, { exitPictureInPicture: exit })
		Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: video })

		const off = player.on('ended', () => {
			player.load(B)
		})

		video.dispatchEvent(new Event('ended'))
		expect(exit).not.toHaveBeenCalled()

		off()
		await sleep(0)
		video.dispatchEvent(new Event('ended'))
		expect(exit).toHaveBeenCalledTimes(1)
		Reflect.deleteProperty(document, 'pictureInPictureElement')
	})

	it('skips a video that is replaced before its engine starts', async () => {
		const { player } = await mounted(A)

		player.load(B)
		player.load({ ...B, videoId: 'videoCCCCCC' })
		await sleep(0)

		expect(engines.map(({ load }) => load.mock.calls[0]?.[0])).toEqual([
			'videoAAAAAA',
			'videoCCCCCC',
		])
		expect(engines[0]?.dispose).toHaveBeenCalledTimes(1)
	})

	it("asks for the current video's captions and drops the old one's late answer", async () => {
		const { player, loadCues } = await mounted(A)
		const late = Promise.withResolvers<TranscriptCue[]>()
		loadCues.mockReturnValueOnce(late.promise)

		player.setTextTrack(0)
		player.load(B)
		late.resolve([transcriptCueFactory.build({ startMs: 0, durationMs: 1000, text: 'Old' })])
		await sleep(0)
		expect(player.activeTextTrack).toBeNull()
		expect(player.captionLines).toEqual([])

		loadCues.mockResolvedValueOnce([
			transcriptCueFactory.build({ startMs: 0, durationMs: 1000, text: 'New' }),
		])
		player.setTextTrack(0)
		await sleep(0)
		expect(player.captionLines).toEqual(['New'])
		expect(loadCues.mock.calls).toEqual([
			['videoAAAAAA', track],
			['videoBBBBBB', track],
		])
	})

	it("offers the old video's position when another one loads without a <video>", async () => {
		const { player, video, events } = await mounted(A)
		playTo(video, 40)
		unmount?.()

		player.load(B)

		expect(events.at(-1)).toEqual({
			name: 'position',
			videoId: 'videoAAAAAA',
			seconds: 40,
			leaving: true,
		})
		// B hasn't played, so there is nothing to save under its id.
		expect(player.position()).toBeNull()
	})

	it('stops on unmount', async () => {
		const { video, events } = await mounted(A)
		playTo(video, 40)
		const before = events.length

		unmount?.()
		playTo(video, 50)

		expect(engines[0]?.dispose).toHaveBeenCalledTimes(1)
		expect(events).toHaveLength(before)
	})
})

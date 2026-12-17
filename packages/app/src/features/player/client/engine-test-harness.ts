import { afterAll, afterEach, beforeAll, mock, spyOn, vi, type Mock } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import type { Playback } from '@sousvide/player/playback'
import { Window } from 'happy-dom'

import { playbackFactory } from '#tests/factories/playback'
import { playerTrackFactory } from '#tests/factories/player-track'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import type * as engineModule from './engine'

const page = new Window({ url: 'http://localhost' })

const browserGlobals = {
	window: page,
	self: page,
	document: page.document,
	navigator: page.navigator,
	location: page.location,
	Event: page.Event,
	EventTarget: page.EventTarget,
	addEventListener: page.addEventListener.bind(page),
	dispatchEvent: page.dispatchEvent.bind(page),
	ManagedMediaSource: page.EventTarget,
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const { default: shaka } = await import('@crutchcrew/shaka')

function spyOnSupported() {
	return spyOn(shaka.Player, 'isBrowserSupported').mockReturnValue(true)
}

function spyOnPolyfill() {
	return spyOn(shaka.polyfill, 'installAll').mockImplementation(() => {
		// Happy DOM has no media platform to polyfill.
	})
}

function spyOnAttach() {
	return spyOn(shaka.Player.prototype, 'attach').mockImplementation(async () => {
		// Tests dispatch track events without attaching a MediaSource.
	})
}

function spyOnTracks() {
	return spyOn(shaka.Player.prototype, 'getVariantTracks').mockReturnValue([])
}

function spyOnFetch() {
	return spyOn(globalThis, 'fetch')
}

let Player: typeof engineModule.Player

const engines: InstanceType<typeof Player>[] = []

export const pending: (() => void | Promise<void>)[] = []

let supportedSpy: ReturnType<typeof spyOnSupported>

let polyfillSpy: ReturnType<typeof spyOnPolyfill>

let attachSpy: ReturnType<typeof spyOnAttach>

let tracksSpy: ReturnType<typeof spyOnTracks>

let fetchSpy: ReturnType<typeof spyOnFetch>

export function setupEngineTests(): void {
	beforeAll(async () => {
		for (const [name, value] of Object.entries(browserGlobals)) {
			Object.defineProperty(globalThis, name, { configurable: true, value })
		}

		// Bun does not apply Vite's asset URL transform.
		await mock.module('@crutchcrew/shaka/transmuxer-worker?url', () => ({
			default: '/worker.js',
		}))
		;({ Player } = await import('./engine'))

		supportedSpy = spyOnSupported()
		polyfillSpy = spyOnPolyfill()
		attachSpy = spyOnAttach()
		tracksSpy = spyOnTracks()
		fetchSpy = spyOnFetch()
	})

	afterEach(async () => {
		await Promise.all(
			engines.splice(0).map(async (engine) => {
				await engine.dispose()
			}),
		)
		await Promise.all(
			pending.splice(0).map(async (finish) => {
				await finish()
			}),
		)
		tracksSpy.mockReturnValue([])
		vi.useRealTimers()
	})

	afterAll(async () => {
		for (const spy of [supportedSpy, polyfillSpy, attachSpy, tracksSpy, fetchSpy]) {
			spy.mockRestore()
		}

		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})
}

export async function loadingEngine(
	diagnosticsEnabled = false,
	playback?: Playback,
	options?: engineModule.QualityPreferences | { ticket: string },
): Promise<{
	engine: InstanceType<typeof Player>
	video: HTMLVideoElement
	player: InstanceType<typeof shaka.Player>
	remote: EventTarget
	onQualityLevels: Mock<() => void>
	onTracks: Mock<() => void>
	onError: Mock<(message: string) => void>
	onStatus: Mock<(status: engineModule.PlaybackStatus) => void>
	fetchPlayback: ReturnType<typeof spyOnFetch>
	/** Answers a load started without `playback` with this one, and waits for the load to finish. */
	finishLoad: (finished: Playback) => Promise<void>
}> {
	const requested = Promise.withResolvers<boolean>()
	const response = Promise.withResolvers<Response>()
	fetchSpy.mockImplementation(
		Object.assign(
			async () => {
				requested.resolve(true)
				const resolvedResponse = await response.promise

				return resolvedResponse.clone()
			},
			{ preconnect: fetch.preconnect },
		),
	)
	const video = document.createElement('video')
	const remote = new EventTarget()
	Object.defineProperty(video, 'remote', { value: remote })

	const onQualityLevels = mock((): void => {
		// Capture published quality lists.
	})

	const onTracks = mock((): void => {
		// Capture published audio and caption tracks.
	})

	const onError = mock<(message: string) => void>()
	const onStatus = mock<(status: engineModule.PlaybackStatus) => void>()

	const withTicket = options !== undefined && 'ticket' in options

	const engine = new Player(
		video,
		{ onQualityLevels, onTracks, onError, onStatus },
		withTicket ? undefined : options,
		undefined,
		withTicket ? options.ticket : undefined,
		diagnosticsEnabled,
	)

	engines.push(engine)

	function spyOnLoad() {
		const loadSpy = spyOn(shaka.Player.prototype, 'load').mockImplementation(async () => {
			// Exercise playback installation without fetching a real manifest.
		})

		pending.push(() => {
			loadSpy.mockRestore()
		})
	}

	if (playback) {
		spyOnLoad()
	}

	const loading = engine.load('abcdefghijk')
	await requested.promise
	pending.push(async () => {
		response.resolve(new Response('{}', { status: 500 }))
		await loading
	})
	// The attach spy captures the real Shaka instance; its fake events exercise the installed listeners.
	const player = attachSpy.mock.contexts.at(-1)

	if (!(player instanceof shaka.Player)) {
		throw new TypeError('Expected attached Shaka player')
	}

	async function finishLoad(finished: Playback) {
		spyOnLoad()
		response.resolve(Response.json({ ...watchDocumentFactory.build(), playback: finished }))
		await loading
	}

	if (playback) {
		await finishLoad(playback)
	}

	return {
		engine,
		video,
		player,
		remote,
		onQualityLevels,
		onTracks,
		onError,
		onStatus,
		fetchPlayback: fetchSpy,
		finishLoad,
	}
}

/** The client reads the ticket fields without verifying the signature. */
export function ticketFor(videoId: string, expSeconds: number): string {
	return `${expSeconds - 900}.${expSeconds}.${videoId}.${'a'.repeat(43)}`
}

export function setTracks(tracks: Shaka.extern.Track[]): void {
	tracksSpy.mockReturnValue(tracks)
}

export { shaka }

/* A 16:9 ladder from 144p to 2160p, playing the 480p: what the viewing-cap specs restrict. */
export const wideTracks = [144, 360, 480, 720, 1080, 2160].map((height) =>
	playerTrackFactory.build({ width: (height * 16) / 9, height, active: height === 480 }),
)

export const START = 1_800_000_000

export const EXPIRES = START + 6 * 60 * 60

export function expiringVod(): Playback {
	return playbackFactory.build({
		manifest: {
			kind: 'mpd',
			mpd: `<MPD><BaseURL>https://example.googlevideo.com/videoplayback?id=video&amp;expire=${EXPIRES}</BaseURL></MPD>`,
		},
	})
}

export function delayPlaybackResponse(
	fetchPlayback: ReturnType<typeof spyOnFetch>,
): (response: Response) => void {
	const response = Promise.withResolvers<Response>()
	fetchPlayback.mockReturnValueOnce(response.promise)

	return response.resolve
}

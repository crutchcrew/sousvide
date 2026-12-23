import { afterAll, afterEach, beforeAll, mock, spyOn, vi, type Mock } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import { Window } from 'happy-dom'

import type { PlayerBackend } from '../backend'
import type { Playback } from '../playback'
import type * as engineModule from './engine'
import { discardDiagnostics, fakeBackend, type FakeBackend } from './engine-backend-test-harness'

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

/**
 * Answers the playback lookups once `answer` settles: the fake backend's, and those a passed
 * backend sends through `fetch`, as `respond` words them. `requested`: the first lookup was made.
 */
function answerLookups(
	backend: FakeBackend,
	respond = (playback: Playback) => Response.json(playback),
) {
	const requested = Promise.withResolvers<boolean>()
	const answer = Promise.withResolvers<Playback>()
	// A load the spec never answers is failed in cleanup, after the engine awaited it.
	answer.promise.catch(() => {
		// The engine reports the failure.
	})
	backend.playback.mockImplementation(async () => {
		requested.resolve(true)

		return answer.promise
	})
	fetchSpy.mockImplementation(
		Object.assign(
			async () => {
				requested.resolve(true)

				try {
					return respond(await answer.promise)
				} catch {
					return new Response('{}', { status: 500 })
				}
			},
			{ preconnect: fetch.preconnect },
		),
	)

	return { requested: requested.promise, answer }
}

/**
 * Starts loading `abcdefghijk` and waits for its playback lookup. With `playback` the load finishes
 * with it; otherwise `finishLoad` answers. The engine gets a fake backend unless one is passed, in
 * which case `fetch` answers its lookup with `respond(playback)`.
 */
export async function loadingEngine(
	diagnosticsEnabled = false,
	playback?: Playback,
	options?:
		| engineModule.QualityPreferences
		| { backend: PlayerBackend; respond: (playback: Playback) => Response },
): Promise<{
	engine: InstanceType<typeof Player>
	backend: FakeBackend
	video: HTMLVideoElement
	player: InstanceType<typeof shaka.Player>
	remote: EventTarget
	onQualityLevels: Mock<() => void>
	onTracks: Mock<() => void>
	onError: Mock<(message: string) => void>
	onStatus: Mock<(status: engineModule.PlaybackStatus) => void>
	/** The fake backend's playback lookup. */
	lookup: FakeBackend['playback']
	fetchSpy: ReturnType<typeof spyOnFetch>
	/** Answers a load started without `playback` with this one, and waits for the load to finish. */
	finishLoad: (finished: Playback) => Promise<void>
}> {
	const custom = options !== undefined && 'backend' in options
	const backend = fakeBackend()
	const { requested, answer } = answerLookups(backend, custom ? options.respond : undefined)
	const video = document.createElement('video')
	const remote = new EventTarget()
	Object.defineProperty(video, 'remote', { value: remote })
	// Happy DOM never loads media; the specs' streams count as playing unless one says otherwise.
	Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })

	const onQualityLevels = mock((): void => {
		// Capture published quality lists.
	})

	const onTracks = mock((): void => {
		// Capture published audio and caption tracks.
	})

	const onError = mock<(message: string) => void>()
	const onStatus = mock<(status: engineModule.PlaybackStatus) => void>()

	const engine = new Player(
		video,
		custom ? options.backend : backend,
		{ onQualityLevels, onTracks, onError, onStatus },
		custom ? undefined : options,
		undefined,
		diagnosticsEnabled ? discardDiagnostics : undefined,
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
	await requested
	pending.push(async () => {
		answer.reject(new Error('Unanswered playback'))
		await loading
	})
	// The attach spy captures the real Shaka instance; its fake events exercise the installed listeners.
	const player = attachSpy.mock.contexts.at(-1)

	if (!(player instanceof shaka.Player)) {
		throw new TypeError('Expected attached Shaka player')
	}

	async function finishLoad(finished: Playback) {
		spyOnLoad()
		answer.resolve(finished)
		await loading
	}

	if (playback) {
		await finishLoad(playback)
	}

	return {
		engine,
		backend,
		video,
		player,
		remote,
		onQualityLevels,
		onTracks,
		onError,
		onStatus,
		lookup: backend.playback,
		fetchSpy,
		finishLoad,
	}
}

export function setTracks(tracks: Shaka.extern.Track[]): void {
	tracksSpy.mockReturnValue(tracks)
}

export async function settleFetch(): Promise<void> {
	// Let the response body and renewal settle while the playback timers stay frozen.
	const { port1, port2 } = new MessageChannel()

	await new Promise<void>((resolve) => {
		port1.addEventListener(
			'message',
			() => {
				port1.close()
				port2.close()
				resolve()
			},
			{ once: true },
		)
		port1.start()
		port2.postMessage(null)
	})
}

export { shaka }

// oxlint-disable bun:test/require-hook, bun:test/no-top-level-hooks -- Shared setup: importing this module installs the browser globals, mocks and their cleanup for the SABR specs

import { afterAll, afterEach, mock, spyOn, type Mock } from 'bun:test'

import { Factory } from 'fishery'
import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter'
import { Window } from 'happy-dom'

import type { PlayerAccess } from '../backend'
import type { Playback } from '../playback'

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
	ManagedMediaSource: page.EventTarget,
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const { default: shaka } = await import('@crutchcrew/shaka')

// Bun does not apply Vite's asset URL transform.
await mock.module('@crutchcrew/shaka/transmuxer-worker?url', () => ({
	default: '/worker.js',
}))

const { Player } = await import('./engine')

const { discardDiagnostics, fakeBackend } = await import('./engine-backend-test-harness')

const supportedSpy = spyOn(shaka.Player, 'isBrowserSupported').mockReturnValue(true)

const polyfillSpy = spyOn(shaka.polyfill, 'installAll').mockImplementation(() => {
	// Happy DOM has no media platform to polyfill.
})

const attachedRemoteSettings: boolean[] = []

const attachSpy = spyOn(shaka.Player.prototype, 'attach').mockImplementation(
	async function attachVideo(this: InstanceType<typeof shaka.Player>, video) {
		await Promise.resolve()
		attachedRemoteSettings.push(video.disableRemotePlayback)
		// Keep the real isRemotePlayback path active while bypassing media platform setup.
		Reflect.set(this, 'video_', video)
	},
)

const tracksSpy = spyOn(shaka.Player.prototype, 'getVariantTracks').mockReturnValue([])

const fetchSpy = spyOn(globalThis, 'fetch')

const engines: InstanceType<typeof Player>[] = []

const pending: (() => void)[] = []

afterEach(async () => {
	await Promise.all(
		engines.splice(0).map(async (engine) => {
			await engine.dispose()
		}),
	)

	for (const finish of pending.splice(0)) {
		finish()
	}

	tracksSpy.mockReturnValue([])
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

async function settleReload(): Promise<void> {
	await new Promise((resolve) => {
		setTimeout(resolve, 0)
	})
}

const playbackFactory = Factory.define<Playback>(() => ({
	videoId: 'abcdefghijk',
	mode: 'sabr',
	protocol: 'sabr',
	sources: ['sabr'],
	manifest: { kind: 'mpd', mpd: '<MPD/>' },
	durationSecs: 60,
	live: null,
	drm: null,
	airplay: null,
	poToken: 'test',
	poTokenMinted: true,
	progressive: null,
	sabr: {
		streamingUrl: 'https://example.googlevideo.com/videoplayback',
		ustreamerConfig: '',
		formats: [],
		clientInfo: { osName: 'test', osVersion: '1', clientName: 1, clientVersion: '1' },
	},
}))

async function sabrEngine(
	diagnosticsEnabled = false,
	playback = playbackFactory.build(),
	access: PlayerAccess | null = null,
): Promise<{
	engine: InstanceType<typeof Player>
	backend: ReturnType<typeof fakeBackend>
	lookup: ReturnType<typeof fakeBackend>['playback']
	player: InstanceType<typeof shaka.Player>
	sabr: SabrStreamingAdapter
	callback: Parameters<SabrStreamingAdapter['onReloadPlayerResponse']>[0]
	onError: Mock<() => void>
	onStatus: Mock<() => void>
	video: HTMLVideoElement
	remote: EventTarget
	loadSettings: boolean[]
}> {
	fetchSpy.mockClear()
	const backend = fakeBackend(access)
	/* The same `playback` object, so a spec can compare what the engine holds against it. */
	backend.playback.mockResolvedValue(playback)
	const video = document.createElement('video')
	// Happy DOM never loads media; a session counts as playing.
	Object.defineProperty(video, 'readyState', { value: 4 })
	const remote = new EventTarget()
	Object.defineProperty(remote, 'state', { value: 'connecting' })
	Object.defineProperty(video, 'remote', { value: remote })
	const loadSettings: boolean[] = []

	const load = spyOn(shaka.Player.prototype, 'load').mockImplementation(async () => {
		await Promise.resolve()
		loadSettings.push(video.disableRemotePlayback)
	})

	// oxlint-disable-next-line typescript/unbound-method -- Called below with the Shaka player as its explicit receiver.
	const unloadPlayer = shaka.Player.prototype.unload

	const unload = spyOn(shaka.Player.prototype, 'unload').mockImplementation(
		async function unloadVideo(this: InstanceType<typeof shaka.Player>) {
			// Exercise Shaka's real buffering events without opening a replacement MediaSource.
			await unloadPlayer.call(this, false)
			// Shaka's MediaSource destroy resets this flag before every replacement load.
			video.disableRemotePlayback = false
		},
	)

	const onReload = spyOn(SabrStreamingAdapter.prototype, 'onReloadPlayerResponse')

	const onError = mock((): void => {
		// Capture terminal errors.
	})

	const onStatus = mock((): void => {
		// Capture playback status.
	})

	const engine = new Player(
		video,
		backend,
		{ onError, onStatus },
		undefined,
		undefined,
		diagnosticsEnabled ? discardDiagnostics : undefined,
	)

	engines.push(engine)
	await engine.load('abcdefghijk')
	const player = attachSpy.mock.contexts.at(-1)
	const sabr = onReload.mock.contexts.at(-1)
	const callback = onReload.mock.calls.at(-1)?.[0]

	if (!(player instanceof shaka.Player) || !(sabr instanceof SabrStreamingAdapter) || !callback) {
		throw new Error('Expected installed SABR session')
	}

	pending.push(() => {
		load.mockRestore()
		unload.mockRestore()
		onReload.mockRestore()
	})

	return {
		engine,
		backend,
		lookup: backend.playback,
		player,
		sabr,
		callback,
		onError,
		onStatus,
		video,
		remote,
		loadSettings,
	}
}

/** Fail on a Shaka upgrade that removes the runtime contract used by the workaround. */
function shakaRemote(video: HTMLVideoElement): RemotePlayback | null {
	if (!('device' in shaka)) {
		throw new Error('Shaka device namespace disappeared')
	}

	const namespace = shaka.device

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Assert the untyped Shaka runtime contract on upgrades.
	if (typeof namespace !== 'object' || namespace === null || !('DeviceFactory' in namespace)) {
		throw new Error('Shaka DeviceFactory disappeared')
	}

	const factory = namespace.DeviceFactory

	if (
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- DeviceFactory is an untyped runtime class.
		typeof factory !== 'function' ||
		!('getDevice' in factory) ||
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Assert the untyped Shaka runtime contract on upgrades.
		typeof factory.getDevice !== 'function'
	) {
		throw new Error('Shaka getDevice disappeared')
	}

	// oxlint-disable-next-line typescript/no-unsafe-call -- Checked the untyped runtime method above.
	const device: unknown = factory.getDevice()

	if (
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Assert the untyped Shaka runtime contract on upgrades.
		typeof device !== 'object' ||
		device === null ||
		!('getRemote' in device) ||
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- This test must fail when the wrapped method disappears.
		typeof device.getRemote !== 'function'
	) {
		throw new Error('Shaka getRemote disappeared')
	}

	// oxlint-disable-next-line typescript/no-unsafe-call -- Shaka omits this method's types; callability is checked above.
	const remote: unknown = device.getRemote(video)

	if (remote === null) {
		return null
	}

	if (remote === video.remote) {
		return video.remote
	}

	throw new Error('Shaka returned an unexpected remote')
}

export {
	attachedRemoteSettings,
	fetchSpy,
	pending,
	playbackFactory,
	sabrEngine,
	settleReload,
	shaka,
	shakaRemote,
	tracksSpy,
}

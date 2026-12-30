/*
 * Sets up a page for mounting the player's parts: happy-dom's globals, and an engine that reports
 * ready as soon as it loads, so nothing streams. Each spec file runs in a fresh global
 * (`--isolate`), so the stand-ins stay in the file that imports this.
 */
import { mock, type Mock } from 'bun:test'

import { Window } from 'happy-dom'

import type { Player, PlayerEvents } from '../../src/engine/engine'

/** The engines made so far, oldest first. */
export const engines: FakeEngine[] = []

type EngineArguments = ConstructorParameters<typeof Player>

class FakeEngine {
	public readonly load: Mock<(videoId: string, startTime?: number) => Promise<void>>
	public readonly events: PlayerEvents
	/** What the player says about keeping and resuming the video's position. */
	public readonly positions: EngineArguments[4]
	public readonly dispose = mock(async () => {
		// Nothing loaded, so nothing to release.
	})
	public readonly seekRange = mock(() => ({ start: 0, end: 100 }))
	public readonly liveEdgeSlack = mock(() => 0)
	public readonly frameRate = mock(() => 25)
	public playbackRate = 1
	public loading = false
	public readonly liveStale = mock(() => false)
	public readonly resetStalls = mock(() => {
		// Nothing streams, so nothing stalls.
	})

	public readonly stayPaused = mock(() => {
		// The fake has no receiver to come back from.
	})

	public readonly markAutoplayed = mock(() => {
		// The fake keeps no autoplay record.
	})

	public readonly position: Mock<() => number | null>

	public constructor(...args: EngineArguments) {
		const { 0: video, 2: events = {}, 4: positions } = args

		this.events = events
		this.positions = positions
		this.position = mock(() => video.currentTime)
		this.load = mock(async () => {
			events.onStatus?.('ready')
		})
		engines.push(this)
	}
}

// oxlint-disable-next-line bun:test/require-hook -- Shared setup: the mock has to be in place before a spec imports the player.
await mock.module('../../src/engine/engine', () => ({ Player: FakeEngine }))

const page = new Window({ url: 'http://localhost' })

/** How `globalThis` gets the page's global under `key`: as the page itself reads it. */
function pageGlobal(key: string): PropertyDescriptor {
	if (key === 'window') {
		return { value: page, configurable: true, writable: true }
	}

	if (key === 'document') {
		return { value: page.document, configurable: true, writable: true }
	}

	const own = Object.getOwnPropertyDescriptor(page, key)

	return own?.get
		? { get: own.get.bind(page), configurable: true }
		: { ...own, configurable: true, writable: true }
}

// Svelte reads the DOM globals as it loads, and events have to be happy-dom's to reach its nodes.
for (const key of [...Object.getOwnPropertyNames(page), 'window', 'document']) {
	if (!(key in globalThis) || key.endsWith('Event')) {
		Object.defineProperty(globalThis, key, pageGlobal(key))
	}
}

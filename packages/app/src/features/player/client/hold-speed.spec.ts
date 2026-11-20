// oxlint-disable eslint/max-lines -- The describe wrapper pushed this file past the limit.

import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn, vi } from 'bun:test'

import { Window } from 'happy-dom'

import { heldRate, HOLD_MS, holdSpeed, type HoldPlayer } from './hold-speed'

const page = new Window({ url: 'http://localhost' })

const browserGlobals = {
	window: page,
	document: page.document,
	Event: page.Event,
	MouseEvent: page.MouseEvent,
	PointerEvent: page.PointerEvent,
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

/** Each test's teardown, run before real timers return so pending hold timers are cleared. */
const teardowns: (() => void)[] = []

/** Mirrors `PlayerState`: the rate to restore is saved when the hold starts. */
class FakePlayer implements HoldPlayer {
	public paused = false
	public playable = true
	public atLiveEdge = false
	public rate = 1
	public heldRate = 2
	#restore = 1
	#held = false

	public holdSpeed(): void {
		this.#held = true
		this.#restore = this.rate
		this.rate = 2
		this.heldRate = 2
	}

	public holdRate(rate: number): void {
		if (this.#held) {
			this.heldRate = rate
			this.rate = rate
		}
	}

	public releaseSpeed(): void {
		if (this.#held) {
			this.#held = false
			this.rate = this.#restore
		}
	}
}

function setup(player = new FakePlayer()) {
	const surface = document.createElement('button')
	document.body.append(surface)

	const captured: number[] = []
	surface.setPointerCapture = (id) => {
		captured.push(id)
	}

	const clicks: string[] = []

	for (const type of ['click', 'dblclick']) {
		surface.addEventListener(type, () => {
			clicks.push(type)
		})
	}

	const stop = holdSpeed(player)(surface)
	teardowns.push(() => {
		stop()
		surface.remove()
	})

	return { player, surface, captured, clicks }
}

function pointer(
	surface: HTMLElement,
	type: string,
	init: { id?: number; x?: number; y?: number; primary?: boolean; button?: number } = {},
) {
	const event = new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: init.id ?? 1,
		isPrimary: init.primary ?? true,
		pointerType: 'mouse',
		button: init.button ?? 0,
		clientX: init.x ?? 0,
		clientY: init.y ?? 0,
	})

	surface.dispatchEvent(event)
}

function click(surface: HTMLElement, detail = 1) {
	surface.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
}

function tap(surface: HTMLElement, detail = 1) {
	pointer(surface, 'pointerdown')
	pointer(surface, 'pointerup')
	click(surface, detail)
}

describe('hold speed', () => {
	afterAll(async () => {
		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})

	beforeEach(() => vi.useFakeTimers())

	afterEach(() => {
		for (const teardown of teardowns.splice(0)) {
			teardown()
		}

		vi.useRealTimers()
	})

	it('engages after the hold delay, not before', () => {
		const { player, surface, captured } = setup()

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS - 1)
		expect(player.rate).toBe(1)

		vi.advanceTimersByTime(1)
		expect(player.rate).toBe(2)
		expect(captured).toEqual([1])
	})

	it('a short press never speeds up and its click goes through', () => {
		const { player, surface, clicks } = setup()

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS - 100)
		pointer(surface, 'pointerup')
		click(surface)
		vi.advanceTimersByTime(HOLD_MS)

		expect(player.rate).toBe(1)
		expect(clicks).toEqual(['click'])
	})

	it('moving more than 10 px before engaging cancels the hold', () => {
		const { player, surface } = setup()

		pointer(surface, 'pointerdown', { x: 100, y: 100 })
		pointer(surface, 'pointermove', { x: 105, y: 105 })
		pointer(surface, 'pointermove', { x: 112, y: 100 })
		vi.advanceTimersByTime(HOLD_MS)

		expect(player.rate).toBe(1)
	})

	it('moving within 10 px keeps the hold, and moving after it engages does not cancel', () => {
		const { player, surface } = setup()

		pointer(surface, 'pointerdown', { x: 100, y: 100 })
		pointer(surface, 'pointermove', { x: 104, y: 104 })
		vi.advanceTimersByTime(HOLD_MS)
		pointer(surface, 'pointermove', { x: 400, y: 400 })

		expect(player.rate).toBe(2)
	})

	it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
		'%s restores the previous rate',
		(type) => {
			const { player, surface } = setup()
			player.rate = 1.5

			pointer(surface, 'pointerdown')
			vi.advanceTimersByTime(HOLD_MS)
			expect(player.rate).toBe(2)

			pointer(surface, type)
			expect(player.rate).toBe(1.5)
		},
	)

	it('window blur and a hidden page restore the previous rate', () => {
		const { player, surface } = setup()
		player.rate = 1.5

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS)
		// oxlint-disable-next-line unicorn/prefer-global-this -- The page's `window`, not Bun's global.
		window.dispatchEvent(new Event('blur'))
		expect(player.rate).toBe(1.5)

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS)
		expect(player.rate).toBe(2)
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
		document.dispatchEvent(new Event('visibilitychange'))
		expect(player.rate).toBe(1.5)
	})

	it('already at 2x still engages and restores 2x', () => {
		const { player, surface } = setup()
		player.rate = 2
		const holdSpy = spyOn(player, 'holdSpeed')

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS)
		pointer(surface, 'pointerup')

		expect(holdSpy).toHaveBeenCalledTimes(1)
		expect(player.rate).toBe(2)
	})

	it.each([
		['paused', { paused: true }],
		['at the live edge', { atLiveEdge: true }],
	])('does not engage when %s, and the click goes through', (_name, state) => {
		const player = Object.assign(new FakePlayer(), state)
		const { surface, clicks } = setup(player)

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS * 2)
		pointer(surface, 'pointerup')
		click(surface)

		expect(player.rate).toBe(1)
		expect(clicks).toEqual(['click'])
	})

	it('the click and double-click after a hold are swallowed, the next click is not', () => {
		const { surface, clicks } = setup()

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS)
		pointer(surface, 'pointerup')
		click(surface, 2)
		surface.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
		expect(clicks).toEqual([])

		tap(surface)
		expect(clicks).toEqual(['click'])
		tap(surface, 2)
		surface.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
		expect(clicks).toEqual(['click', 'click', 'dblclick'])
	})

	it('a quick click after a hold goes through, and its double-click does not', () => {
		const { surface, clicks } = setup()

		pointer(surface, 'pointerdown')
		vi.advanceTimersByTime(HOLD_MS)
		pointer(surface, 'pointerup')
		click(surface)
		tap(surface, 2)
		surface.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))

		expect(clicks).toEqual(['click'])
	})

	it('a second pointer is ignored while one is down', () => {
		const { player, surface } = setup()

		pointer(surface, 'pointerdown', { id: 1 })
		pointer(surface, 'pointerdown', { id: 2, primary: false })
		pointer(surface, 'pointerup', { id: 2, primary: false })
		vi.advanceTimersByTime(HOLD_MS)
		expect(player.rate).toBe(2)

		pointer(surface, 'pointerup', { id: 1 })
		expect(player.rate).toBe(1)
	})

	it('only the primary mouse button holds', () => {
		const { player, surface } = setup()

		pointer(surface, 'pointerdown', { button: 2 })
		vi.advanceTimersByTime(HOLD_MS)

		expect(player.rate).toBe(1)
	})

	it('the context menu is blocked during a press and allowed otherwise', () => {
		const { surface } = setup()

		function menu() {
			return surface.dispatchEvent(new Event('contextmenu', { bubbles: true, cancelable: true }))
		}

		expect(menu()).toBe(true)
		pointer(surface, 'pointerdown')
		expect(menu()).toBe(false)
		pointer(surface, 'pointerup')
		expect(menu()).toBe(true)
	})

	describe('heldRate', () => {
		it('steps the held rate by 0.25 per 32 px between 1.25x and 3x', () => {
			expect([0, 31, 32, 64, -32, -64, 1000, -1000].map((dx) => heldRate(dx, 2))).toEqual([
				2, 2, 2.25, 2.5, 1.75, 1.5, 3, 1.25,
			])
		})
	})
})

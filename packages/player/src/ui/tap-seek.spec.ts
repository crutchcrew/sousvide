import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test'

import { Window } from 'happy-dom'

import {
	createTapSeeker,
	SEQUENCE_MS,
	tapSeek,
	TOGGLE_WAIT_MS,
	zoneAt,
	type Side,
} from './tap-seek'

const STEP = 10

/** Stands in for the parts of the player the test doesn't watch. */
function ignore(): void {
	// Nothing to do: the test only watches fullscreen.
}

describe('tap-seek', () => {
	describe('zoneAt', () => {
		it.each([
			[0, 'back'],
			[34, 'back'],
			[35, 'centre'],
			[50, 'centre'],
			[65, 'centre'],
			[66, 'forward'],
			[100, 'forward'],
		] as const)('puts %d of 100 pixels in the %s zone', (x, zone) => {
			expect(zoneAt(x, 100)).toBe(zone)
		})

		it('treats a surface without width as the middle', () => {
			expect(zoneAt(0, 0)).toBe('centre')
		})
	})

	describe('createTapSeeker', () => {
		let toggles = 0
		let controlToggles = 0
		let seeks: Side[] = []
		let seeker: ReturnType<typeof createTapSeeker>

		beforeEach(() => {
			vi.useFakeTimers()
			toggles = 0
			controlToggles = 0
			seeks = []
			seeker = createTapSeeker({
				toggle: () => {
					toggles += 1
				},
				toggleControls: () => {
					controlToggles += 1
				},
				seek: (side) => {
					seeks.push(side)
				},
			})
		})

		afterEach(() => {
			seeker.dispose()
			vi.useRealTimers()
		})

		describe('a single tap on a side', () => {
			it('toggles playback only after the wait for a second tap', () => {
				seeker.tap({ zone: 'back', keyboard: false, touch: false })

				vi.advanceTimersByTime(TOGGLE_WAIT_MS - 1)
				expect(toggles).toBe(0)

				vi.advanceTimersByTime(1)
				expect({ toggles, seeks }).toEqual({ toggles: 1, seeks: [] })
			})
		})

		describe('a second tap on the same side within the wait', () => {
			it('seeks one step and never toggles', () => {
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS - 1)
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS * 5)

				expect({ toggles, seeks }).toEqual({ toggles: 0, seeks: ['forward'] })
			})
		})

		describe('further taps within the sequence window', () => {
			it('seek again on every tap', () => {
				seeker.tap({ zone: 'back', keyboard: false, touch: false })
				seeker.tap({ zone: 'back', keyboard: false, touch: false })
				vi.advanceTimersByTime(SEQUENCE_MS - 1)
				seeker.tap({ zone: 'back', keyboard: false, touch: false })
				vi.advanceTimersByTime(SEQUENCE_MS - 1)
				seeker.tap({ zone: 'back', keyboard: false, touch: false })

				expect(seeks).toEqual(['back', 'back', 'back'])
			})

			it('start over with a single tap after the window', () => {
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				vi.advanceTimersByTime(SEQUENCE_MS)
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS)

				expect({ toggles, seeks }).toEqual({ toggles: 1, seeks: ['forward'] })
			})
		})

		describe('a tap elsewhere', () => {
			it('on the other side ends the sequence and starts a wait of its own', () => {
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				seeker.tap({ zone: 'forward', keyboard: false, touch: false })
				seeker.tap({ zone: 'back', keyboard: false, touch: false })

				vi.advanceTimersByTime(TOGGLE_WAIT_MS)
				expect({ toggles, seeks }).toEqual({ toggles: 1, seeks: ['forward'] })
			})

			it('in the middle toggles at once and drops a pending side tap', () => {
				seeker.tap({ zone: 'back', keyboard: false, touch: false })
				seeker.tap({ zone: 'centre', keyboard: false, touch: false })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS * 5)

				expect({ toggles, seeks }).toEqual({ toggles: 1, seeks: [] })
			})

			it('by keyboard toggles at once even over a side', () => {
				seeker.tap({ zone: 'forward', keyboard: true, touch: false })

				expect({ toggles, seeks }).toEqual({ toggles: 1, seeks: [] })
			})
		})

		describe('a touch tap', () => {
			it('toggles the controls, not playback, on a touch tap in the centre', () => {
				seeker.tap({ zone: 'centre', keyboard: false, touch: true })

				expect({ toggles, controlToggles, seeks }).toEqual({
					toggles: 0,
					controlToggles: 1,
					seeks: [],
				})

				vi.advanceTimersByTime(TOGGLE_WAIT_MS * 5)
				expect({ toggles, controlToggles }).toEqual({ toggles: 0, controlToggles: 1 })
			})

			it.each(['back', 'forward'] as const)(
				'toggles the controls after the wait on a touch tap on a side (%s)',
				(zone) => {
					seeker.tap({ zone, keyboard: false, touch: true })

					vi.advanceTimersByTime(TOGGLE_WAIT_MS - 1)
					expect({ toggles, controlToggles }).toEqual({ toggles: 0, controlToggles: 0 })

					vi.advanceTimersByTime(1)
					expect({ toggles, controlToggles, seeks }).toEqual({
						toggles: 0,
						controlToggles: 1,
						seeks: [],
					})
				},
			)

			it('still seeks on a touch double tap on a side', () => {
				seeker.tap({ zone: 'forward', keyboard: false, touch: true })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS - 1)
				seeker.tap({ zone: 'forward', keyboard: false, touch: true })
				vi.advanceTimersByTime(TOGGLE_WAIT_MS * 5)

				expect({ toggles, controlToggles, seeks }).toEqual({
					toggles: 0,
					controlToggles: 0,
					seeks: ['forward'],
				})
			})
		})

		describe('a mouse click', () => {
			it.each(['centre', 'back'] as const)(
				'still toggles playback on a mouse click (%s)',
				(zone) => {
					seeker.tap({ zone, keyboard: false, touch: false })
					vi.advanceTimersByTime(TOGGLE_WAIT_MS)

					expect({ toggles, controlToggles }).toEqual({ toggles: 1, controlToggles: 0 })
				},
			)
		})

		describe('after dispose', () => {
			it('toggles nothing more', () => {
				seeker.tap({ zone: 'back', keyboard: false, touch: false })
				seeker.dispose()
				vi.advanceTimersByTime(TOGGLE_WAIT_MS * 5)

				expect(toggles).toBe(0)
			})
		})
	})

	describe('tapSeek', () => {
		const page = new Window({ url: 'http://localhost' })

		const browserGlobals = {
			document: page.document,
			MouseEvent: page.MouseEvent,
			PointerEvent: page.PointerEvent,
		}

		const originalGlobals = Object.keys(browserGlobals).map(
			(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
		)

		beforeAll(() => {
			for (const [name, value] of Object.entries(browserGlobals)) {
				Object.defineProperty(globalThis, name, { configurable: true, value })
			}
		})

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

		it('does not toggle fullscreen on a touch double tap in the centre', () => {
			const surface = document.createElement('button')

			const player = {
				canSeek: true,
				playable: true,
				seekBy: ignore,
				seekForward: ignore,
				seekStep: STEP,
				toggleControls: ignore,
				togglePlay: ignore,
				fullscreens: 0,
				toggleFullscreen: async () => {
					player.fullscreens += 1
					await Promise.resolve()
				},
			}

			const detach = tapSeek(player)(surface)

			surface.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }))
			surface.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }))

			expect(player.fullscreens).toBe(0)

			surface.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }))
			surface.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }))

			expect(player.fullscreens).toBe(1)
			detach?.()
		})
	})
})

import type { PlayerState } from './player.state'

/** How long a press must last before playback speeds up; shorter presses stay clicks. */
export const HOLD_MS = 500

/** Movement past this many pixels before the hold engages is a drag or a scroll, not a hold. */
export const HOLD_SLOP_PX = 10

/** Sliding a finger this many pixels sideways during a hold moves the held rate one step. */
export const HELD_STEP_PX = 32

/** The held rate moves in steps of this size. */
export const HELD_STEP = 0.25

/** The slowest rate a slide can hold. */
export const HELD_MIN_RATE = 1.25

/** The fastest rate a slide can hold. */
export const HELD_MAX_RATE = 3

/**
 * The rate a hold that began at `start` plays at after the finger slid `dx` pixels sideways (right is
 * faster): one step per `HELD_STEP_PX`, counted from the press point, within the allowed range.
 */
export function heldRate(dx: number, start: number): number {
	const steps = Math.trunc(dx / HELD_STEP_PX)

	return Math.min(HELD_MAX_RATE, Math.max(HELD_MIN_RATE, start + steps * HELD_STEP))
}

/** What the gesture reads and drives; `PlayerState` provides it. */
export type HoldPlayer = Pick<
	PlayerState,
	'paused' | 'playable' | 'atLiveEdge' | 'heldRate' | 'holdSpeed' | 'holdRate' | 'releaseSpeed'
>

/** Whether pressing now should start a hold: only while playing, and never at a live stream's edge. */
function canHold(player: HoldPlayer): boolean {
	return player.playable && !player.paused && !player.atLiveEdge
}

interface ClickSwallower {
	/** A hold engaged: the click its release produces is not a real click. */
	hold: () => void
	/** A new press began; a click that never arrived for the last hold must not eat this one. */
	press: () => void
	/**
	 * Whether to swallow this click. Only the click a hold's release produces is swallowed: the
	 * browser counts that click into the next one's `detail`, so a genuine quick click must still pass.
	 */
	click: (detail: number) => boolean
	/** Whether to swallow this double-click, which pairs the swallowed hold click with the next click. */
	doubleClick: () => boolean
}

/**
 * Tracks the click and double-click a finished hold leaves behind, so they don't toggle play/pause
 * or fullscreen. The double-click is swallowed while the chain lasts, because the browser pairs the
 * swallowed click with the next one. A click with `detail` 1 is a fresh single click and ends the
 * chain, so a later genuine double-click toggles fullscreen again.
 */
export function createClickSwallower(): ClickSwallower {
	let afterHold = false
	let chained = false

	return {
		hold() {
			afterHold = true
		},
		press() {
			afterHold = false
		},
		click(detail) {
			if (afterHold) {
				afterHold = false
				chained = true

				return true
			}

			if (detail <= 1) {
				chained = false
			}

			return false
		},
		doubleClick() {
			return chained
		},
	}
}

/** Stops the click and double-click a hold leaves behind before the handlers that toggle play and fullscreen. */
function swallowHoldClicks(surface: HTMLElement, swallower: ClickSwallower, signal: AbortSignal) {
	surface.addEventListener(
		'click',
		(event) => {
			if (swallower.click(event.detail)) {
				event.stopImmediatePropagation()
			}
		},
		{ signal, capture: true },
	)
	surface.addEventListener(
		'dblclick',
		(event) => {
			if (swallower.doubleClick()) {
				event.stopImmediatePropagation()
			}
		},
		{ signal, capture: true },
	)
}

/**
 * Press and hold the video to play at 2x until release, like YouTube. On touch, sliding sideways during
 * the hold changes the held rate (`heldRate`). Attach it to the surface that takes clicks. A scroll
 * on a phone cancels the pending hold, because the surface lets the page pan vertically.
 */
export function holdSpeed(player: HoldPlayer): (surface: HTMLElement) => () => void {
	return (surface) => {
		const swallower = createClickSwallower()
		let pointerId: number | null = null
		let start = { x: 0, y: 0 }
		let timer: ReturnType<typeof setTimeout> | null = null
		let engaged = false
		/* Touch only: the rate the hold started at, which a sideways slide counts from. */
		let touch = false
		let slideFrom: number | null = null

		function end() {
			if (timer !== null) {
				clearTimeout(timer)
			}

			timer = null
			pointerId = null

			if (engaged) {
				engaged = false
				player.releaseSpeed()
			}
		}

		function engage() {
			timer = null

			if (pointerId === null || !canHold(player)) {
				end()

				return
			}

			engaged = true
			swallower.hold()
			player.holdSpeed()
			slideFrom = touch ? player.heldRate : null
			// So the release is seen even when the pointer has left the surface.
			surface.setPointerCapture(pointerId)
		}

		function onPointerDown(event: PointerEvent) {
			if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) {
				return
			}

			if (pointerId !== null) {
				return
			}

			swallower.press()

			if (!canHold(player)) {
				return
			}

			;({ pointerId } = event)
			touch = event.pointerType !== 'mouse'
			start = { x: event.clientX, y: event.clientY }
			timer = setTimeout(engage, HOLD_MS)
		}

		function onPointerMove(event: PointerEvent) {
			if (event.pointerId !== pointerId) {
				return
			}

			if (engaged) {
				if (slideFrom !== null) {
					player.holdRate(heldRate(event.clientX - start.x, slideFrom))
				}

				return
			}

			if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_SLOP_PX) {
				end()
			}
		}

		function onPointerEnd(event: PointerEvent) {
			if (event.pointerId === pointerId) {
				end()
			}
		}

		function onContextMenu(event: Event) {
			// Touch browsers open a menu on a long press, which would cover the video.
			if (pointerId !== null) {
				event.preventDefault()
			}
		}

		function onVisibilityChange() {
			if (document.visibilityState === 'hidden') {
				end()
			}
		}

		const controller = new AbortController()
		const { signal } = controller

		surface.addEventListener('pointerdown', onPointerDown, { signal })
		surface.addEventListener('pointermove', onPointerMove, { signal })
		surface.addEventListener('pointerup', onPointerEnd, { signal })
		surface.addEventListener('pointercancel', onPointerEnd, { signal })
		surface.addEventListener('lostpointercapture', onPointerEnd, { signal })
		surface.addEventListener('contextmenu', onContextMenu, { signal })
		swallowHoldClicks(surface, swallower, signal)
		window.addEventListener('blur', end, { signal })
		document.addEventListener('visibilitychange', onVisibilityChange, { signal })

		return () => {
			end()
			controller.abort()
		}
	}
}

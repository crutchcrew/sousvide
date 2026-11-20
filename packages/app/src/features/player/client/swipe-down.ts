import type { Attachment } from 'svelte/attachments'

import type { PlayerState } from './player.state'

/** A touch must move past this many pixels to become a drag rather than a tap or hold. */
export const DRAG_SLOP_PX = 12

/** A swipe down must travel at least this many pixels to leave fullscreen. */
export const SWIPE_DOWN_PX = 80

/** A swipe down must get there within this long (milliseconds). */
export const SWIPE_DOWN_MS = 600

/** A swipe down is mostly vertical: its sideways travel stays under this share of its downward travel. */
const SWIPE_DOWN_DRIFT = 0.5

/**
 * What a touch that moved by `dx` and `dy` pixels in `ms` milliseconds is doing: still `pending`
 * (a tap or a hold in the making), a quick `swipe-down`, or a drag left to the `page`.
 */
export function classifyDrag(
	dx: number,
	dy: number,
	ms: number,
): 'pending' | 'swipe-down' | 'page' {
	const across = Math.abs(dx)
	const down = Math.abs(dy)

	if (dy >= SWIPE_DOWN_PX && ms <= SWIPE_DOWN_MS && across <= dy * SWIPE_DOWN_DRIFT) {
		return 'swipe-down'
	}

	return across > DRAG_SLOP_PX || down > DRAG_SLOP_PX ? 'page' : 'pending'
}

/** What the gesture reads and drives; `PlayerState` provides it. */
export type SwipeDownPlayer = Pick<PlayerState, 'fullscreen' | 'speedHeld' | 'toggleFullscreen'>

interface Press {
	id: number
	x: number
	y: number
	at: number
	mode: 'undecided' | 'page' | 'ignored'
	/** The last move was a swipe down in time; released in fullscreen it leaves fullscreen. */
	swiped: boolean
}

/**
 * A quick touch swipe down on the video surface leaves fullscreen. A press that turned into a hold
 * (`speedHeld`) belongs to `holdSpeed`; other drags and mouse input are left alone. Attach it to the
 * surface with `touch-action: none` in fullscreen so the browser delivers the downward moves.
 */
export function swipeDown(player: SwipeDownPlayer): Attachment<HTMLElement> {
	return (surface) => {
		let press: Press | null = null

		function drop() {
			press = null
		}

		function onPointerDown(event: PointerEvent) {
			if (!event.isPrimary || event.pointerType === 'mouse' || press) {
				return
			}

			press = {
				id: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				at: event.timeStamp,
				mode: 'undecided',
				swiped: false,
			}
		}

		function onPointerMove(event: PointerEvent) {
			if (!press || event.pointerId !== press.id || press.mode === 'ignored') {
				return
			}

			if (player.speedHeld) {
				// The hold engaged first: this press adjusts the held rate instead.
				press.mode = 'ignored'

				return
			}

			const dx = event.clientX - press.x
			const dy = event.clientY - press.y
			const verdict = classifyDrag(dx, dy, event.timeStamp - press.at)

			if (press.mode === 'undecided' && verdict !== 'pending') {
				press.mode = 'page'
			}

			if (press.mode === 'page') {
				press.swiped = verdict === 'swipe-down' || (press.swiped && dy >= SWIPE_DOWN_PX)
			}
		}

		function onPointerUp(event: PointerEvent) {
			if (!press || event.pointerId !== press.id) {
				return
			}

			const { mode, swiped } = press

			drop()

			if (mode === 'page' && swiped && player.fullscreen) {
				// oxlint-disable-next-line eslint/no-void -- toggleFullscreen handles its own refusals and never rejects.
				void player.toggleFullscreen()
			}
		}

		function onPointerCancel(event: PointerEvent) {
			if (press && event.pointerId === press.id) {
				drop()
			}
		}

		const controller = new AbortController()
		const { signal } = controller

		surface.addEventListener('pointerdown', onPointerDown, { signal })
		surface.addEventListener('pointermove', onPointerMove, { signal })
		surface.addEventListener('pointerup', onPointerUp, { signal })
		surface.addEventListener('pointercancel', onPointerCancel, { signal })

		return () => {
			drop()
			controller.abort()
		}
	}
}

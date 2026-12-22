import type { Attachment } from 'svelte/attachments'

import type { PlayerState } from './player.state'

/** The share of the picture's width, from each edge, that seeks instead of toggling playback. */
export const SIDE_ZONE = 0.35

/** A tap on a side waits this long for a second one before it toggles play/pause (milliseconds). */
export const TOGGLE_WAIT_MS = 300

/** After a seek tap, a further tap on the same side within this long keeps the sequence going (milliseconds). */
export const SEQUENCE_MS = 600

export type Side = 'back' | 'forward'

export type Zone = Side | 'centre'

/** Which zone of a surface `width` pixels wide a press at `x` (from its left edge) falls in. */
export function zoneAt(x: number, width: number): Zone {
	if (width <= 0) {
		return 'centre'
	}

	const ratio = x / width

	if (ratio < SIDE_ZONE) {
		return 'back'
	}

	return ratio > 1 - SIDE_ZONE ? 'forward' : 'centre'
}

interface TapSeekOptions {
	/** Plays or pauses. */
	toggle: () => void
	/** Shows the controls, or hides them while they are showing; what a single touch tap does. */
	toggleControls: () => void
	/** Seeks one step towards `side`; the player's skip overlay shows the result. */
	seek: (side: Side) => void
}

interface Tap {
	zone: Zone
	/** Enter or space on the focused surface: never a tap on a place. */
	keyboard: boolean
	/** A finger or pen, not a mouse: a single tap toggles the controls instead of playback. */
	touch: boolean
}

interface TapSeeker {
	tap: (tap: Tap) => void
	/** Drops timers without toggling, for when the surface goes away. */
	dispose: () => void
}

/**
 * The tap sequence of YouTube's mobile player, for touch and mouse alike. A tap on a side waits a moment
 * for a second one: alone it toggles play/pause, as the second tap of a pair it seeks a step towards
 * that side, and each further tap on the same side within the window seeks another step. A tap anywhere
 * else (the other side, the middle, the keyboard) ends the sequence and is a plain tap of its own; the
 * wait it interrupted is dropped rather than toggling too, so quick taps never flicker playback.
 * A single touch tap toggles the controls where a mouse click or key would toggle playback: at once in
 * the middle, after the wait on a side. The sequence itself is the same for both.
 */
export function createTapSeeker({ toggle, toggleControls, seek }: TapSeekOptions): TapSeeker {
	let waiting: { side: Side; timer: ReturnType<typeof setTimeout> } | null = null
	let sequence: { side: Side; timer: ReturnType<typeof setTimeout> } | null = null

	function dropWait() {
		if (waiting) {
			clearTimeout(waiting.timer)
			waiting = null
		}
	}

	function endSequence() {
		if (sequence) {
			clearTimeout(sequence.timer)
			sequence = null
		}
	}

	/* Seeks a step towards `side`, continuing the running sequence on that side or starting one. */
	function seekInSequence(side: Side) {
		if (sequence) {
			clearTimeout(sequence.timer)
		}

		seek(side)
		sequence = { side, timer: setTimeout(endSequence, SEQUENCE_MS) }
	}

	function tap({ zone, keyboard, touch }: Tap) {
		const act = touch && !keyboard ? toggleControls : toggle

		if (keyboard || zone === 'centre') {
			dropWait()
			endSequence()
			act()

			return
		}

		if (sequence?.side === zone || waiting?.side === zone) {
			dropWait()
			seekInSequence(zone)

			return
		}

		dropWait()
		endSequence()

		waiting = {
			side: zone,
			timer: setTimeout(() => {
				waiting = null
				act()
			}, TOGGLE_WAIT_MS),
		}
	}

	return {
		tap,
		dispose() {
			dropWait()
			endSequence()
		},
	}
}

/** What the gesture reads and drives; `PlayerState` provides it. */
export type TapSeekPlayer = Pick<
	PlayerState,
	| 'canSeek'
	| 'playable'
	| 'seekBy'
	| 'seekForward'
	| 'seekStep'
	| 'toggleControls'
	| 'toggleFullscreen'
	| 'togglePlay'
>

/**
 * Taps on the left and right side of the video seek by `seekStep` and the middle keeps its clicks:
 * click plays or pauses, double-click toggles fullscreen. On touch (a finger or pen, by the pointer
 * type of the press that made the click) a single tap toggles the controls instead and a double tap
 * in the middle does nothing, as fullscreen has its button. Attach it to the surface that takes clicks,
 * after `holdSpeed`, whose capture listeners swallow the click a press-and-hold leaves behind so it is
 * never counted as a tap. The seeks go through the player, so the same skip overlay shows them as for the
 * keyboard. Where the player can't seek the whole surface is the middle.
 */
export function tapSeek(player: TapSeekPlayer): Attachment<HTMLElement> {
	return (surface) => {
		const seeker = createTapSeeker({
			toggle: () => {
				player.togglePlay()
			},
			toggleControls: () => {
				player.toggleControls()
			},
			seek(side) {
				if (side === 'back') {
					player.seekBy(-player.seekStep)
				} else {
					// A sponsor prompt may take the forward seek and jump further than a step.
					player.seekForward()
				}
			},
		})

		function zoneOf(event: MouseEvent): Zone {
			if (!player.canSeek || !player.playable) {
				return 'centre'
			}

			const { left, width } = surface.getBoundingClientRect()

			return zoneAt(event.clientX - left, width)
		}

		/* The pointer type of the latest press: a click carries none, and a touchscreen laptop's mouse must
		   still click as a mouse. Pen counts as touch. */
		let touch = false

		function onPointerDown(event: PointerEvent) {
			touch = event.pointerType === 'touch' || event.pointerType === 'pen'
		}

		function onClick(event: MouseEvent) {
			// Enter and space on the focused surface report no clicks.
			seeker.tap({ zone: zoneOf(event), keyboard: event.detail === 0, touch })
		}

		function onDoubleClick(event: MouseEvent) {
			/* A double-click on a side is two taps, handled above; only the middle toggles fullscreen, and
			   not on touch, where it would flip the controls and jump to fullscreen by accident. */
			if (!touch && zoneOf(event) === 'centre') {
				// oxlint-disable-next-line eslint/no-void -- toggleFullscreen handles its own refusals and never rejects.
				void player.toggleFullscreen()
			}
		}

		const controller = new AbortController()
		const { signal } = controller

		surface.addEventListener('pointerdown', onPointerDown, { capture: true, signal })
		surface.addEventListener('click', onClick, { signal })
		surface.addEventListener('dblclick', onDoubleClick, { signal })

		return () => {
			controller.abort()
			seeker.dispose()
		}
	}
}

import {
	anchorFor,
	CAPTION_DRAG_THRESHOLD,
	clampBox,
	type Box,
	type CaptionAnchor,
} from '@sousvide/player/engine/captions'
import type { Attachment } from 'svelte/attachments'

/** Whether `target` is in the captions, where the player root leaves presses alone. */
export function isCaptionTarget(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest('[data-player-captions]') !== null
}

interface Press {
	pointerId: number
	x: number
	y: number
	start: Box
	picture: Pick<Box, 'width' | 'height'>
}

/** Attach to the caption block. Dragging keeps it inside its parent picture. */
export function captionDrag(
	player: { placeCaptions: (anchor: CaptionAnchor) => void },
	dragging: (active: boolean) => void,
): Attachment<HTMLElement> {
	return (block) => {
		let press: Press | null = null
		let active = false

		function end() {
			const pointerId = press?.pointerId
			press = null

			if (pointerId !== undefined && block.hasPointerCapture(pointerId)) {
				block.releasePointerCapture(pointerId)
			}

			if (active) {
				active = false
				dragging(false)
			}
		}

		function onPointerDown(event: PointerEvent) {
			if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || press) {
				return
			}

			const bounds = block.parentElement?.getBoundingClientRect()

			if (!bounds || bounds.width === 0 || bounds.height === 0) {
				return
			}

			const rect = block.getBoundingClientRect()
			const { pointerId, clientX, clientY } = event

			press = {
				pointerId,
				x: clientX,
				y: clientY,
				start: {
					left: rect.left - bounds.left,
					top: rect.top - bounds.top,
					width: rect.width,
					height: rect.height,
				},
				picture: { width: bounds.width, height: bounds.height },
			}
			block.setPointerCapture(pointerId)
		}

		function onPointerMove(event: PointerEvent) {
			if (press === null || event.pointerId !== press.pointerId) {
				return
			}

			const { start, picture } = press
			const dx = event.clientX - press.x
			const dy = event.clientY - press.y

			if (!active) {
				if (Math.hypot(dx, dy) < CAPTION_DRAG_THRESHOLD) {
					return
				}

				active = true
				dragging(true)
			}

			// Measure every move from the original rect so cue changes cannot accumulate drift.
			const moved = { ...start, left: start.left + dx, top: start.top + dy }
			player.placeCaptions(anchorFor(clampBox(moved, picture), picture))
		}

		function onPointerEnd(event: PointerEvent) {
			if (event.pointerId === press?.pointerId) {
				end()
			}
		}

		const controller = new AbortController()
		const { signal } = controller

		block.addEventListener('pointerdown', onPointerDown, { signal })
		block.addEventListener('pointermove', onPointerMove, { signal })
		block.addEventListener('pointerup', onPointerEnd, { signal })
		block.addEventListener('pointercancel', onPointerEnd, { signal })
		block.addEventListener('lostpointercapture', onPointerEnd, { signal })
		window.addEventListener('blur', end, { signal })

		return () => {
			controller.abort()
			end()
		}
	}
}

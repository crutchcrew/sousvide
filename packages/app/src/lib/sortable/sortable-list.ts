import { RowMover, rowsOf, type SortableOptions } from './row-mover'

const HANDLE = '[data-drag-handle]'

/** A finger that stays this long on a row lifts it: before the browser's own long press, at 400 ms or later. */
const HOLD_MS = 350

/** A finger that moves further than this while it is held scrolls the page instead. */
const HOLD_SLOP_PX = 8

interface Hold {
	pointerId: number
	x: number
	y: number
	timer: ReturnType<typeof setTimeout>
}

class SortableList {
	readonly #list: HTMLElement

	readonly #mover: RowMover

	#hold: Hold | null = null

	/** The pointer that has lifted a row. */
	#dragging: number | null = null

	/** A touch that lifted a row neither scrolls nor clicks until the finger leaves, even after Escape. */
	#ownsTouch = false

	public constructor(list: HTMLElement, options: SortableOptions) {
		this.#list = list
		this.#mover = new RowMover(list, options)
	}

	public bind(): void {
		const list = this.#list

		list.addEventListener('keydown', this.#onArrow)
		list.addEventListener('pointerdown', this.#onDown)
		list.addEventListener('pointermove', this.#onPointerMove)
		list.addEventListener('pointerup', this.#onUp)
		list.addEventListener('pointercancel', this.#onCancel)
		list.addEventListener('lostpointercapture', this.#onCancel)
		// On before the finger lands and not passive: Safari ignores a later one, and only it can stop the scroll.
		list.addEventListener('touchmove', this.#onTouch, { passive: false })
		list.addEventListener('touchend', this.#onTouch, { passive: false })
		// The browser's own answers to a long press on a link.
		list.addEventListener('contextmenu', this.#refuse)
		list.addEventListener('dragstart', this.#refuse)
	}

	public cancel(): void {
		this.#dropHold()
		this.#endDrag()
		this.#mover.reset()
	}

	readonly #onArrow = (event: KeyboardEvent) => {
		const row = this.#rowAt(event, HANDLE)

		if (!row || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
			return
		}

		event.preventDefault()

		const rows = rowsOf(this.#list)
		const from = rows.indexOf(row)
		const to = from + (event.key === 'ArrowUp' ? -1 : 1)
		const neighbour = rows.find((_, index) => index === to)

		if (this.#dragging !== null || !neighbour) {
			return
		}

		const after = to < from ? (rows.find((_, index) => index === to - 1) ?? null) : neighbour

		this.#mover.swap(row, neighbour, after)
	}

	readonly #onDown = (event: PointerEvent) => {
		// A second finger makes it a pinch or a scroll.
		this.#dropHold()

		if (this.#dragging !== null || event.button !== 0) {
			return
		}

		this.#ownsTouch = false

		const gripped = this.#rowAt(event, HANDLE)

		if (gripped) {
			event.preventDefault()
			gripped.querySelector<HTMLElement>(HANDLE)?.focus({ preventScroll: true })
			this.#lift(gripped, event)

			return
		}

		const row = this.#rowAt(event, 'li')

		if (
			event.pointerType === 'mouse' ||
			!event.isPrimary ||
			!row?.querySelector(HANDLE) ||
			this.#rowAt(event, 'button')
		) {
			return
		}

		this.#hold = {
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			timer: setTimeout(() => {
				this.#hold = null
				this.#lift(row, event)

				if ('vibrate' in navigator) {
					navigator.vibrate(10)
				}
			}, HOLD_MS),
		}
	}

	readonly #onPointerMove = (event: PointerEvent) => {
		const hold = this.#hold

		if (
			hold?.pointerId === event.pointerId &&
			Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLOP_PX
		) {
			this.#dropHold()
		}

		if (this.#dragging === event.pointerId) {
			this.#mover.point(event.clientY)
		}
	}

	readonly #onUp = (event: PointerEvent) => {
		this.#dropHold()

		if (this.#dragging === event.pointerId) {
			this.#mover.point(event.clientY)
			this.#endDrag()
			this.#mover.drop()
		}
	}

	readonly #onCancel = (event: PointerEvent) => {
		// Capturing a touch takes it from the element it landed on, which loses it.
		if (event.type === 'lostpointercapture' && event.target !== this.#list) {
			return
		}

		this.#dropHold()

		if (this.#dragging === event.pointerId) {
			this.#endDrag()
			this.#mover.putBack()
		}
	}

	readonly #onEscape = (event: KeyboardEvent) => {
		if (event.key === 'Escape') {
			event.preventDefault()
			event.stopPropagation()
			this.#endDrag()
			this.#mover.putBack()
		}
	}

	readonly #onTouch = (event: TouchEvent) => {
		if (!this.#ownsTouch) {
			return
		}

		// Not a pull to refresh either (`layouts/pull-to-refresh.client.ts`), which has to see the end of the touch.
		if (event.type === 'touchmove') {
			event.stopPropagation()
		}

		if (event.cancelable) {
			event.preventDefault()
		}
	}

	readonly #refuse = (event: Event) => {
		if (this.#hold || this.#dragging !== null) {
			event.preventDefault()
		}
	}

	/** The row of an event on an element that matches `selector`, or in one. */
	#rowAt(event: Event, selector: string): HTMLElement | null {
		const found = event.target instanceof Element ? event.target.closest(selector) : null

		return rowsOf(this.#list).find((row) => row.contains(found)) ?? null
	}

	#dropHold(): void {
		clearTimeout(this.#hold?.timer)
		this.#hold = null
	}

	#lift(row: HTMLElement, { pointerId, pointerType, clientY }: PointerEvent): void {
		// First: it throws for a pointer that is gone, which must not leave a drag behind.
		this.#list.setPointerCapture(pointerId)
		this.#dragging = pointerId
		this.#ownsTouch = pointerType !== 'mouse'
		document.addEventListener('keydown', this.#onEscape, { capture: true })
		this.#mover.lift(row, clientY)
	}

	/** Gives the pointer back. */
	#endDrag(): void {
		const pointerId = this.#dragging

		this.#dragging = null
		document.removeEventListener('keydown', this.#onEscape, { capture: true })

		if (pointerId !== null && this.#list.hasPointerCapture(pointerId)) {
			this.#list.releasePointerCapture(pointerId)
		}
	}
}

/**
 * Lets the rows of `list` (its `<li>` children) be reordered: by the `[data-drag-handle]` in each,
 * with a mouse, a finger or the arrow keys, or by holding a finger on the row. The lifted row has
 * `data-dragging`. Returns a function that ends a drag, for when the list leaves the page.
 */
export function makeSortable(list: HTMLElement, options: SortableOptions): () => void {
	const sortable = new SortableList(list, options)

	sortable.bind()

	return () => {
		sortable.cancel()
	}
}

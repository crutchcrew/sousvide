import { EdgeScroll } from './edge-scroll'
import { place } from './placement'
import { Slides } from './slides'

export interface SortableOptions {
	/**
	 * Puts `row` below `after`, or first for null, before it returns. A move it leaves undone is
	 * refused, and the row goes back to its place.
	 */
	onMove: (row: HTMLElement, after: HTMLElement | null) => void
}

interface Lifted {
	row: HTMLElement
	/** The pointer, and how far below the top of the row it holds it. */
	y: number
	grab: number
	/** The row the lifted one would land below. */
	after: HTMLElement | null
	edges: EdgeScroll
	frame: number
}

/** Dev builds add a stray `<script>` to the list, so only the `<li>` rows count. */
export function rowsOf(list: HTMLElement): HTMLElement[] {
	return [...list.children].filter((el) => el instanceof HTMLLIElement)
}

/**
 * Moves the rows of a list, whatever the gesture. While one is lifted the rows stay where they are in
 * the DOM: it and the ones making room for it only get a `translate`, so nothing around the list moves
 * and more rows can be appended meanwhile.
 */
export class RowMover {
	readonly #list: HTMLElement

	readonly #onMove: SortableOptions['onMove']

	#lifted: Lifted | null = null

	/** How far each row that makes room is moved. */
	readonly #shifts = new Map<HTMLElement, number>()

	readonly #slides: Slides

	public constructor(list: HTMLElement, { onMove }: SortableOptions) {
		this.#list = list
		this.#onMove = onMove
		// A dropped row stays above the others until it has arrived.
		this.#slides = new Slides(list, (row) => {
			if (row !== this.#lifted?.row) {
				delete row.dataset.dragging
			}
		})
	}

	/** Moves a row to just below `after`, next to where it is: `neighbour` takes its place. */
	public swap(row: HTMLElement, neighbour: HTMLElement, after: HTMLElement | null): void {
		this.#slides.run([row, neighbour], () => {
			this.#move(row, after)
			row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
		})
	}

	public lift(row: HTMLElement, y: number): void {
		const grab = y - row.getBoundingClientRect().top

		// One that is still settling is caught where it is.
		this.#slides.stop(row)
		row.dataset.dragging = ''

		this.#lifted = {
			row,
			y,
			grab,
			after: null,
			edges: new EdgeScroll(this.#list, y),
			frame: requestAnimationFrame(this.#onFrame),
		}
		this.#follow(this.#lifted)
	}

	/** The pointer moved: the row is there with the next frame. */
	public point(y: number): void {
		if (this.#lifted) {
			this.#lifted.y = y
		}
	}

	/** Lets the row go where it is. */
	public drop(): void {
		if (this.#lifted?.row.isConnected === true) {
			// The pointer can come and go between two frames.
			this.#follow(this.#lifted)
			this.#settle(this.#lifted.after)
		} else {
			this.#settle()
		}
	}

	/** Lets the row go back to where it was. */
	public putBack(): void {
		this.#settle()
	}

	/** Puts everything back at once, without a slide. */
	public reset(): void {
		this.#release()?.style.removeProperty('translate')
		this.#clearShifts()
		this.#slides.stopAll()

		for (const row of rowsOf(this.#list)) {
			delete row.dataset.dragging
		}
	}

	/** Every frame, not only when the pointer moves: rows that scroll into view can take another height. */
	readonly #onFrame = (time: number) => {
		const lifted = this.#lifted

		if (!lifted) {
			return
		}

		// A row whose removal was under way when it was lifted is gone; its gesture ends without it.
		if (lifted.row.isConnected) {
			lifted.edges.step(lifted.y, time)
			this.#follow(lifted)
			lifted.frame = requestAnimationFrame(this.#onFrame)
		} else {
			this.#settle()
		}
	}

	/** Puts the lifted row under the pointer and moves the gap to where it would land. */
	#follow(lifted: Lifted): void {
		const { row } = lifted
		const list = this.#list
		const rows = rowsOf(list)
		const from = rows.indexOf(row)
		const listTop = row.offsetParent === list ? 0 : list.offsetTop

		const { top, index, shifts } = place(
			// Offsets leave out every `translate` and slide.
			rows.map((item) => ({ top: item.offsetTop, height: item.offsetHeight })),
			from,
			lifted.y - lifted.grab - list.getBoundingClientRect().top + listTop,
		)

		lifted.after = rows.filter((item) => item !== row)[index - 1] ?? null
		row.style.translate = `0 ${top - row.offsetTop}px`

		const changed = [...rows.entries()].filter(
			([at, item]) => (shifts[at] ?? 0) !== (this.#shifts.get(item) ?? 0),
		)

		if (changed.length > 0) {
			this.#slides.run(
				changed.map(([, item]) => item),
				() => {
					for (const [at, item] of changed) {
						this.#shift(item, shifts[at] ?? 0)
					}
				},
			)
		}
	}

	#shift(row: HTMLElement, shift: number): void {
		if (shift === 0) {
			this.#shifts.delete(row)
			row.style.removeProperty('translate')
		} else {
			this.#shifts.set(row, shift)
			row.style.translate = `0 ${shift}px`
		}
	}

	#clearShifts(): void {
		for (const row of this.#shifts.keys()) {
			this.#shift(row, 0)
		}
	}

	#release(): HTMLElement | null {
		const lifted = this.#lifted

		if (!lifted) {
			return null
		}

		this.#lifted = null
		cancelAnimationFrame(lifted.frame)

		return lifted.row
	}

	/** Lets the row go: below `after`, or without it back to where it was. */
	#settle(after?: HTMLElement | null): void {
		const row = this.#release()

		if (!row) {
			return
		}

		const rows = rowsOf(this.#list)
		const before = rows[rows.indexOf(row) - 1] ?? null

		this.#slides.run([row, ...this.#shifts.keys()], () => {
			row.style.removeProperty('translate')
			this.#clearShifts()

			if (after !== undefined && after !== before) {
				this.#move(row, after)
			}
		})
	}

	#move(row: HTMLElement, after: HTMLElement | null): void {
		const { style } = this.#list
		const focused = row.contains(document.activeElement) ? document.activeElement : null

		// The rows on screen already are where the move puts them, so the browser must not scroll to make up for it.
		style.setProperty('overflow-anchor', 'none')
		this.#onMove(row, after)
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				style.removeProperty('overflow-anchor')
			})
		})

		// Moving an element in the DOM takes the focus from it.
		if (focused instanceof HTMLElement) {
			focused.focus({ preventScroll: true })
		}
	}
}

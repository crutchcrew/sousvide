const TIMING: KeyframeAnimationOptions = {
	duration: 200,
	// `--ease-interaction` of the theme.
	easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)',
}

/** Slides rows of a list to their new places (FLIP). With reduced motion they are there at once. */
export class Slides {
	readonly #list: HTMLElement

	readonly #onArrived: (row: HTMLElement) => void

	readonly #running = new Map<HTMLElement, Animation>()

	public constructor(list: HTMLElement, onArrived: (row: HTMLElement) => void) {
		this.#list = list
		this.#onArrived = onArrived
	}

	/** Makes a change and slides `rows` from where they were seen before it. */
	public run(rows: HTMLElement[], change: () => void): void {
		const isReduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		const before = new Map(rows.map((row) => [row, this.#topOf(row)]))

		// First, so that a scroll the change makes goes to where the rows are and not where they are seen.
		for (const row of rows) {
			this.stop(row)
		}

		change()

		const distances = rows.map((row) => (before.get(row) ?? 0) - this.#topOf(row))

		for (const [index, row] of rows.entries()) {
			const distance = distances[index] ?? 0

			if (isReduced || Math.abs(distance) < 0.5) {
				this.#onArrived(row)
			} else {
				this.#start(row, distance)
			}
		}
	}

	/** Puts the row in its place at once, without `onArrived`. */
	public stop(row: HTMLElement): void {
		this.#running.get(row)?.cancel()
		this.#running.delete(row)
	}

	public stopAll(): void {
		for (const row of this.#running.keys()) {
			this.stop(row)
		}
	}

	#start(row: HTMLElement, distance: number): void {
		const slide = row.animate(
			[{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
			TIMING,
		)

		this.#running.set(row, slide)
		slide.addEventListener('finish', () => {
			// It can be replaced between its last frame and this event.
			if (this.#running.get(row) === slide) {
				this.#running.delete(row)
				this.#onArrived(row)
			}
		})
	}

	/** Relative to the list, so a scroll in between doesn't count. */
	#topOf(row: HTMLElement): number {
		return row.getBoundingClientRect().top - this.#list.getBoundingClientRect().top
	}
}

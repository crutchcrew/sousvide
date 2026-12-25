/** How close to the top or bottom of the scroller the pointer starts scrolling it. */
const EDGE_PX = 96

const SCROLL_PX_PER_S = 1400

/** The nearest element around the list that scrolls, or the page. */
function scrollerOf(list: HTMLElement): Element {
	for (let el = list.parentElement; el && el !== document.body; el = el.parentElement) {
		if (
			el.scrollHeight > el.clientHeight &&
			['auto', 'scroll'].includes(getComputedStyle(el).overflowY)
		) {
			return el
		}
	}

	return document.scrollingElement ?? document.documentElement
}

/** Scrolls what the list is in while a pointer is held near its top or bottom. */
export class EdgeScroll {
	readonly #list: HTMLElement

	readonly #scroller: Element

	/** Where the pointer went down, while it is still near an edge: there only moving on towards the edge scrolls. */
	#start: number | null

	#time = performance.now()

	/** The part of a pixel that is still to be scrolled. */
	#rest = 0

	public constructor(list: HTMLElement, y: number) {
		this.#list = list
		this.#scroller = scrollerOf(list)
		this.#start = y
	}

	/** One frame: faster the closer the pointer is to the edge, for as long as there is more of the list there. */
	public step(y: number, time: number): void {
		// A tab that was in the background doesn't make up for the time.
		const seconds = Math.max(0, Math.min(time - this.#time, 50)) / 1000
		const speed = this.#speedAt(y) * SCROLL_PX_PER_S

		this.#time = time
		this.#rest = speed === 0 ? 0 : this.#rest + speed * seconds

		const distance = Math.trunc(this.#rest)

		this.#rest -= distance
		this.#scroller.scrollBy({ top: distance, behavior: 'instant' })
	}

	/** From -1, full speed up, to 1. */
	#speedAt(y: number): number {
		const box = this.#scroller.getBoundingClientRect()
		const isPage = this.#scroller === document.scrollingElement
		const top = isPage ? 0 : box.top
		const bottom = isPage ? window.innerHeight : box.bottom
		const edge = Math.min(EDGE_PX, (bottom - top) / 4)
		const depth = Math.max(0, y - bottom + edge) - Math.max(0, top + edge - y)

		if (depth === 0) {
			this.#start = null

			return 0
		}

		const list = this.#list.getBoundingClientRect()
		const isTowardsEdge = this.#start === null || (y - this.#start) * depth > 0
		const hasMore = depth > 0 ? list.bottom > bottom - edge : list.top < top + edge

		return isTowardsEdge && hasMore ? Math.max(-1, Math.min(1, depth / edge)) : 0
	}
}

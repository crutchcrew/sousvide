import { whenInView } from '#/lib/in-view'
import { attributeText } from '#/lib/plural-attribute'

import { keepLists, LINK, LIST } from './kept-lists'

/** Pages loaded by scrolling before the list waits for a click, so the footer stays reachable. */
const SCROLL_PAGES = 5

/** The line below the link that says a page is loading or failed; only some lists have one. */
const RETRY = '[data-load-more-retry]'

const GROUP = '[data-load-more-group]'

type Watch = (link: Element, callback: () => void) => () => void

function watchLink(link: Element, callback: () => void): () => void {
	return whenInView(link, callback, { rootMargin: '0px 0px 100% 0px' })
}

/** The rows of a list: its videos by id, or the cards or items directly in it. */
function rowsOf(list: Element): HTMLElement[] {
	return [
		...list.querySelectorAll<HTMLElement>(
			'li[data-video-id], [data-load-more-list] > :is(article, li)',
		),
	]
}

/** Reads a fragment; null for anything that is not one. */
async function readPage(pending: Promise<Response | null>): Promise<DocumentFragment | null> {
	try {
		const response = await pending

		if (
			response?.ok !== true ||
			response.headers.get('Content-Type')?.includes('text/html') !== true
		) {
			return null
		}

		return document.createRange().createContextualFragment(await response.text())
	} catch {
		return null
	}
}

/**
 * Moves the rows of `incoming` to the end of `list` and returns them. A row dragged below the last
 * one comes again with the next page, so rows already listed are left out. A group both sides share
 * (a day of the history) goes on instead of starting over.
 */
function appendRows(list: Element, incoming: Element): HTMLElement[] {
	const listed = new Set(rowsOf(list).flatMap((row) => row.dataset.videoId ?? []))

	for (const row of rowsOf(incoming)) {
		if (row.dataset.videoId !== undefined && listed.has(row.dataset.videoId)) {
			row.remove()
		}
	}

	const rows = rowsOf(incoming)

	for (const row of rows) {
		row.dataset.appended = ''
	}

	const last = [...list.querySelectorAll<HTMLElement>(GROUP)].at(-1)
	const first = incoming.querySelector<HTMLElement>(GROUP)

	if (first && last?.dataset.loadMoreGroup === first.dataset.loadMoreGroup) {
		last?.querySelector('ul')?.append(...(first.querySelector('ul')?.childNodes ?? []))
		first.remove()
	}

	list.append(...incoming.childNodes)

	return rows
}

/** The line that tells a screen reader what was loaded. It has to be on the page before its text changes. */
function statusLine(list: Element): HTMLElement {
	const next = list.nextElementSibling

	if (next instanceof HTMLElement && next.dataset.loadMoreStatus !== undefined) {
		return next
	}

	const line = document.createElement('p')
	line.setAttribute('role', 'status')
	line.className = 'sr-only'
	line.dataset.loadMoreStatus = ''
	list.after(line)

	return line
}

/** Loads the pages of one list on one page, one at a time. */
class Pager {
	#link: HTMLAnchorElement

	readonly #list: HTMLElement

	readonly #retryRow: HTMLElement | null

	readonly #signal: AbortSignal

	readonly #watch: Watch

	#stopWatching: (() => void) | null = null

	#loading = false

	/** The visitor asked for the page being loaded, rather than scrolled near the link. */
	#asked = false

	public constructor(
		link: HTMLAnchorElement,
		list: HTMLElement,
		{ signal, watch }: { signal: AbortSignal; watch: Watch },
	) {
		this.#link = link
		this.#list = list
		this.#retryRow = document.querySelector<HTMLElement>(RETRY)
		this.#retryRow?.querySelector('button')?.addEventListener('click', this.#onRetry)
		this.#signal = signal
		this.#watch = watch
		signal.addEventListener('abort', () => this.#stopWatching?.())
	}

	/** From here on a click on the link loads the next page into the list. */
	public takeClicks(): this {
		this.#link.addEventListener('click', this.#onClick)

		return this
	}

	public async load(pending?: Promise<Response | null>): Promise<void> {
		this.#loading = true
		this.#stopWatching?.()
		this.#list.setAttribute('aria-busy', 'true')

		const status = statusLine(this.#list)

		this.#showRow('Loading more…')

		const page = await readPage(
			pending ?? fetch(this.#link.dataset.partial ?? '', { signal: this.#signal }),
		)

		// The visitor has left, and the page is being swapped out.
		if (this.#signal.aborted) {
			return
		}

		this.#loading = false
		this.#list.removeAttribute('aria-busy')

		const incoming = page?.querySelector(LIST)

		if (page && incoming) {
			this.#land(incoming, page.querySelector<HTMLAnchorElement>(LINK), status)
		} else {
			this.#giveUp(status)
		}
	}

	readonly #onClick = (event: MouseEvent) => {
		// Opening the page in a new tab or window stays the browser's.
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
			return
		}

		event.preventDefault()
		this.#asked = true

		if (!this.#loading) {
			this.#loadNext()
		}
	}

	readonly #onRetry = () => {
		if (!this.#loading) {
			this.takeClicks()
			this.#loadNext()
		}
	}

	readonly #loadNext = () => {
		// Never rejects: a page that fails is given up on.
		// oxlint-disable-next-line eslint/no-void -- see above
		void this.load()
	}

	/** Puts a loaded page into the list and its link in the place of the last one. */
	#land(incoming: Element, next: HTMLAnchorElement | null, status: HTMLElement): void {
		const rows = appendRows(this.#list, incoming)
		const link = this.#link

		// The link is about to go: whoever was on it carries on at the rows that took its place.
		const moveFocus =
			this.#asked ||
			document.activeElement === link ||
			this.#retryRow?.contains(document.activeElement) === true

		const pages = Number(this.#list.dataset.loadedPages ?? 0) + 1

		this.#list.dataset.loadedPages = `${pages}`
		this.#asked = false
		this.#hideRow()

		if (rows.length > 0) {
			status.textContent = attributeText(link.dataset.loadedMessage, rows.length)
		} else {
			status.textContent = next ? '' : 'No more results'
		}

		if (next) {
			link.replaceWith(next)
			this.#link = next
			this.takeClicks()

			if (pages >= SCROLL_PAGES) {
				next.dataset.loadMore = 'click'
			} else {
				this.#stopWatching = this.#watch(next, this.#loadNext)
			}
		} else {
			link.remove()
		}

		if (moveFocus) {
			const first = rows.at(0)

			// A row takes focus only from here, not from the Tab key.
			first?.setAttribute('tabindex', '-1')

			const target = first ?? next
			target?.focus()
		}
	}

	#showRow(message: string): void {
		const text = this.#retryRow?.querySelector('span')

		if (this.#retryRow && text) {
			text.textContent = message
			this.#retryRow.hidden = false
		}
	}

	#hideRow(): void {
		this.#retryRow?.setAttribute('hidden', '')
		this.#retryRow?.querySelector('button')?.setAttribute('hidden', '')
	}

	/**
	 * Leaves the link as the server made it: a click navigates, starting with the one that is waiting,
	 * unless the list can offer to try again.
	 */
	#giveUp(status: HTMLElement): void {
		this.#link.removeEventListener('click', this.#onClick)

		if (this.#retryRow) {
			this.#asked = false
			// The button stays while it tries again, so whoever pressed it keeps their place.
			this.#retryRow.querySelector('button')?.removeAttribute('hidden')
			this.#showRow('Couldn’t load more.')
			status.textContent = 'Couldn’t load more.'
		} else if (this.#asked) {
			this.#link.click()
		}
	}
}

/**
 * Takes over the link to the next page of the list on this page, with the request for that page
 * already on its way. `signal` aborts when the visitor leaves.
 */
export async function loadMore(
	link: HTMLAnchorElement,
	pending: Promise<Response | null>,
	{ signal, watch = watchLink }: { signal: AbortSignal; watch?: Watch },
): Promise<void> {
	const list = document.querySelector<HTMLElement>(LIST)

	if (signal.aborted || !list) {
		return
	}

	keepLists((restored, leaving) => {
		const restoredList = document.querySelector<HTMLElement>(LIST)

		// One that still loads on scroll is taken over by the component's script, as on a first visit.
		if (restoredList && restored.dataset.loadMore === 'click') {
			new Pager(restored, restoredList, { signal: leaving, watch }).takeClicks()
		}
	})

	await new Pager(link, list, { signal, watch }).takeClicks().load(pending)
}

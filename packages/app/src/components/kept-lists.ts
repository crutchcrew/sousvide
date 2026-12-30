import { PLAYLIST_CHANGED, SUBSCRIPTION_CHANGED, TITLES_CHANGED } from '#/lib/list-changes'

/*
 * The router puts the scroll position back right after it swaps a page in, when a list that had
 * grown is one page long again. So a grown list is copied when its page is left, and put into the
 * page the visitor returns to before the swap. Copies live in memory: a reload starts at page one.
 * The home feed is kept too: it never grows, but loading it again would show other videos.
 */

export const LIST = '[data-load-more-list]'

export const LINK = 'a[data-load-more]'

/** Most lists kept at once; the ones left longest ago go first. */
const KEPT_MAX = 5

interface KeptList {
	/** The path and query of the list's page. */
	url: string
	/** The list in a document of its own, where its images and islands do nothing. */
	list: HTMLElement
	/** The link below it; null when its last page was loaded. */
	link: Element | null
}

/** By the place of their page in the session history (`history.state.index`, set by the router). */
const kept = new Map<number, KeptList>()

let keeping = false

type OnRestored = (link: HTMLAnchorElement, leaving: AbortSignal) => void

let takeOver: OnRestored | null = null

/** The history entry on screen. While going back or forward `history.state` is the next one's already. */
let shown = -1

/** The navigation under way posts a form, which may change any list or the account. */
let posting = false

function historyIndex(): number {
	// SAFETY: every page with a list has the router, which gives each history entry a state with its index.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	const state = history.state as { index: number } | null

	return state?.index ?? -1
}

function address({ pathname, search }: URL): string {
	return pathname + search
}

/** Has a copied subscribe button (`subscribe-button.svelte`) start from `subscribed` when it hydrates. */
function setSubscribed(island: Element, subscribed: boolean): void {
	island.setAttribute(
		'props',
		(island.getAttribute('props') ?? '').replace(
			/"initialSubscribed":\[0,(?:true|false)\]/u,
			`"initialSubscribed":[0,${subscribed}]`,
		),
	)
}

/** A copied island has to hydrate again, which `ssr` asks for, from what its button showed last. */
function resetIsland(island: Element): void {
	const button = island.querySelector('[aria-pressed]')

	island.setAttribute('ssr', '')

	if (button) {
		setSubscribed(island, button.getAttribute('aria-pressed') === 'true')
	}
}

/** The height `contain-intrinsic-block-size` stands for: the row's without its padding and border. */
function contentHeight(row: Element): number {
	const style = getComputedStyle(row)

	return [
		style.paddingTop,
		style.paddingBottom,
		style.borderTopWidth,
		style.borderBottomWidth,
	].reduce(
		(height, edge) => height - Number(edge.replace('px', '')),
		row.getBoundingClientRect().height,
	)
}

function copyOf(list: HTMLElement): HTMLElement {
	const heights = [...list.querySelectorAll('[data-appended]')].map((row) => contentHeight(row))

	const copy = document.implementation.createHTMLDocument().importNode(list, true)

	// Rows far off screen take their estimated height until they are rendered, so the one they had is the estimate.
	for (const [index, row] of copy.querySelectorAll<HTMLElement>('[data-appended]').entries()) {
		row.style.setProperty('contain-intrinsic-block-size', `auto ${heights[index]}px`)
	}

	// They ran on the page that was left.
	for (const script of copy.querySelectorAll('script')) {
		script.remove()
	}

	for (const island of copy.querySelectorAll('astro-island')) {
		resetIsland(island)
	}

	return copy
}

function keep(index: number, url: string): void {
	const list = document.querySelector<HTMLElement>(LIST)

	kept.delete(index)

	// The answer to a removal under way would reach only the row that is left behind.
	if (
		list?.dataset.loadedPages === undefined ||
		list.querySelector('[data-remove-btn][disabled]')
	) {
		return
	}

	const link = document.querySelector(LINK)

	kept.set(index, { url, list: copyOf(list), link: link && document.importNode(link, true) })

	for (const oldest of [...kept.keys()].slice(0, -KEPT_MAX)) {
		kept.delete(oldest)
	}
}

function videoIds(list: Element): (string | undefined)[] {
	return [...list.querySelectorAll<HTMLElement>('li[data-video-id]')].map(
		(row) => row.dataset.videoId,
	)
}

/**
 * Whether a playlist its owner can reorder changed elsewhere, as far as its first page tells: a row
 * moved in an old order would land somewhere else than it was dropped.
 */
function isReordered(copy: HTMLElement, current: HTMLElement): boolean {
	const before = videoIds(copy)

	return (
		current.dataset.canReorder !== undefined &&
		videoIds(current).some((id, index) => id !== before[index])
	)
}

/**
 * Puts the kept list into the page, unless the page has no list any more or it fits on one page now.
 * The home feed always does, so it has no link to go by.
 */
function restore(page: Document, { url, list, link }: KeptList, to: URL): void {
	const target = page.querySelector<HTMLElement>(LIST)
	const next = page.querySelector(LINK)

	if (
		url !== address(to) ||
		!target ||
		(!next && target.dataset.homeFeed === undefined) ||
		isReordered(list, target)
	) {
		return
	}

	target.replaceChildren(...page.importNode(list, true).childNodes)
	target.dataset.loadedPages = list.dataset.loadedPages

	if (link) {
		next?.replaceWith(page.importNode(link, true))
	} else {
		next?.remove()
	}
}

/**
 * Starts keeping lists. `onRestored` gets the link below a restored list once its page is on
 * screen, and a signal that aborts when that page is left. Only the first one given is used, and
 * other later calls change nothing.
 */
export function keepLists(onRestored?: OnRestored): void {
	takeOver ??= onRestored ?? null

	if (keeping) {
		return
	}

	keeping = true
	shown = historyIndex()

	document.addEventListener(PLAYLIST_CHANGED, ({ detail: { playlistId } }) => {
		for (const [index, { list }] of kept) {
			if (list.dataset.playlistId?.startsWith(playlistId) === true) {
				kept.delete(index)
			}
		}
	})

	document.addEventListener(SUBSCRIPTION_CHANGED, ({ detail: { channelId, subscribed } }) => {
		for (const { list } of kept.values()) {
			for (const island of list.querySelectorAll(`astro-island[props*="${channelId}"]`)) {
				setSubscribed(island, subscribed)
			}
		}
	})

	document.addEventListener(TITLES_CHANGED, () => {
		kept.clear()
	})

	document.addEventListener('astro:before-preparation', (event) => {
		posting = event.formData !== undefined
	})

	document.addEventListener('astro:before-swap', (event) => {
		const { from, to, navigationType, newDocument } = event
		const index = historyIndex()

		// The other page is for another account, or a visitor who has signed out: nothing may be kept for it.
		if (
			posting ||
			newDocument.documentElement.dataset.viewer !== document.documentElement.dataset.viewer
		) {
			kept.clear()

			return
		}

		if (navigationType === 'traverse') {
			keep(shown, address(from))

			const list = kept.get(index)

			if (list) {
				restore(newDocument, list, to)
			}

			return
		}

		if (navigationType === 'push') {
			keep(index, address(from))
		}

		// The new page takes the place of the entries after this one, or of this one.
		for (const key of kept.keys()) {
			if (key > index || (key === index && navigationType === 'replace')) {
				kept.delete(key)
			}
		}
	})

	// Not `astro:page-load`, which waits for the transition: Back can be pressed before it ends.
	document.addEventListener('astro:after-swap', () => {
		shown = historyIndex()
	})

	document.addEventListener('astro:page-load', () => {
		const link = document.querySelector<HTMLAnchorElement>(LINK)

		if (link && takeOver) {
			const leaving = new AbortController()

			document.addEventListener(
				'astro:before-swap',
				() => {
					leaving.abort()
				},
				{ once: true },
			)
			takeOver(link, leaving.signal)
		}
	})
}

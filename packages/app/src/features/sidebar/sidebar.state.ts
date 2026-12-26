import { invariant } from '@crutchcrew/invariant'
import type { AstroGlobal } from 'astro'

const SIDEBAR_COOKIE = 'sousvide:sidebar'

const TOGGLE = '[data-toggle]'

/* The header's search, which stays usable beside the open drawer: its toggle (below desktop) and its form. */
const SEARCH = '[data-search-toggle], #header-search'

type SidebarMode = 'overlay' | 'push'

interface SidebarServerState {
	open: boolean
	mode: SidebarMode
}

/* Elements made inert while the overlay drawer is open, so Tab and assistive tech stay inside it. */
let inerted: Element[] = []

/* Makes an element inert, or, when it holds a control that stays usable, everything in it but that control. */
function inertAround(element: Element): void {
	if (element.matches(`${TOGGLE}, ${SEARCH}`) || element.hasAttribute('inert')) {
		return
	}

	if (element.querySelector(SEARCH) === null) {
		element.setAttribute('inert', '')
		inerted.push(element)

		return
	}

	for (const child of element.children) {
		inertAround(child)
	}
}

export const Sidebar = {
	getServerState(Astro: AstroGlobal): SidebarServerState {
		'use server'
		const isWatchPage = Astro.url.pathname === '/watch'

		return {
			/* Desktop push starts collapsed; only an explicit open is remembered. */
			open: !isWatchPage && Astro.cookies.get(SIDEBAR_COOKIE)?.value === 'true',
			mode: isWatchPage ? 'overlay' : 'push',
		}
	},

	get element(): HTMLElement | null {
		return typeof document === 'undefined'
			? null
			: document.querySelector<HTMLElement>('#app-sidebar')
	},

	get open(): boolean {
		return this.element?.dataset.sidebarOpen === 'true'
	},

	mode(pathname: string): SidebarMode {
		return pathname === '/watch' ? 'overlay' : 'push'
	},

	/* Overlay on Watch at every width and on every page below 1000 px; push elsewhere. */
	get overlay(): boolean {
		return (
			this.mode(globalThis.location.pathname) === 'overlay' ||
			!globalThis.matchMedia('(min-width: 62.5rem)').matches
		)
	},

	/* Makes everything but the drawer, its toggle and the header's search inert: at every level from the drawer up to <body>, all other siblings. */
	trapFocus(): void {
		this.releaseFocus()

		for (let node = this.element; node && node !== document.body; node = node.parentElement) {
			for (const sibling of node.parentElement?.children ?? []) {
				if (sibling !== node) {
					inertAround(sibling)
				}
			}
		}

		/* The drawer slides in from `visibility: hidden`: retry until a frame lets its first link take focus. */
		const close = this.element?.querySelector<HTMLElement>('a[href], button:not(:disabled)')
		let tries = 10

		function focusClose(): void {
			close?.focus()

			tries -= 1

			if (document.activeElement !== close && tries > 0 && inerted.length > 0) {
				requestAnimationFrame(focusClose)
			}
		}

		focusClose()
	},

	/* Keeps Tab inside the open drawer: wraps from its last focusable element to the first and back. */
	wrapTab(event: KeyboardEvent): void {
		if (event.key !== 'Tab' || inerted.length === 0) {
			return
		}

		const focusable = [
			...(this.element?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? []),
		].filter((element) => element.checkVisibility())

		const [first] = focusable
		const last = focusable.at(-1)
		const target = event.shiftKey ? first : last

		if (
			document.activeElement === target ||
			this.element?.contains(document.activeElement) !== true
		) {
			event.preventDefault()
			;(event.shiftKey ? last : first)?.focus()
		}
	},

	releaseFocus(): void {
		for (const element of inerted) {
			element.removeAttribute('inert')
		}

		inerted = []
	},

	setButtonExpanded(open: boolean): void {
		document
			.querySelector<HTMLButtonElement>(TOGGLE)
			?.setAttribute('aria-expanded', open ? 'true' : 'false')
	},

	writeOpenCookie(): void {
		const maxAge = 60 * 60 * 24 * 365
		// oxlint-disable-next-line unicorn/no-document-cookie -- The write must be synchronous: the next request reads it, and the async Cookie Store API cannot guarantee that.
		document.cookie = `${SIDEBAR_COOKIE}=true; path=/; max-age=${maxAge}; samesite=lax`
	},

	setOpen(isOpen: boolean): void {
		if (this.open === isOpen) {
			return
		}

		/* Only the desktop push state is remembered; a drawer always starts closed. */
		const persist = !this.overlay

		if (isOpen) {
			if (this.element) {
				this.element.dataset.sidebarOpen = 'true'
			}

			this.setButtonExpanded(true)

			if (!persist) {
				this.trapFocus()

				return
			}

			this.writeOpenCookie()

			return
		}

		const trapped = inerted.length > 0

		this.releaseFocus()

		if (this.element) {
			/* Closing hides the drawer, which would drop focus to the page: hand it back to the header's toggle. */
			if (trapped || this.element.contains(document.activeElement)) {
				document.querySelector<HTMLElement>(TOGGLE)?.focus()
			}

			delete this.element.dataset.sidebarOpen
		}

		this.setButtonExpanded(false)

		if (!persist) {
			return
		}

		// oxlint-disable-next-line unicorn/no-document-cookie -- Same synchronous write as writeOpenCookie.
		document.cookie = `${SIDEBAR_COOKIE}=; path=/; max-age=0; samesite=lax`
	},

	toggle(): void {
		this.setOpen(!this.open)
	},

	/*
	 * Closes the overlay drawer for a press outside it. A press on the header's search goes on to
	 * its field: closing hands focus to the Menu button, so the field takes it after that, and in
	 * the same handler, because iOS brings the keyboard up only for a focus made inside the tap's own.
	 */
	dismiss(target: Element): void {
		this.setOpen(false)

		if (target.closest(SEARCH)) {
			document.querySelector<HTMLElement>('#header-search [data-slot="search:input"]')?.focus()
		}
	},

	/* `keepOpen`: Menu was pressed before page-load, so the open state, and the drawer's trap, are the user's. */
	stateSync({ keepOpen = false } = {}): void {
		invariant(Sidebar.element, 'Sidebar element not found')

		if (!keepOpen) {
			const cookie = document.cookie
				.split('; ')
				.find((part) => part.startsWith(`${SIDEBAR_COOKIE}=`))

			const open = !Sidebar.overlay && cookie?.split('=')[1] === 'true'

			if (open) {
				Sidebar.element.dataset.sidebarOpen = 'true'
			} else {
				delete Sidebar.element.dataset.sidebarOpen
			}

			Sidebar.setButtonExpanded(open)

			/* A navigation ends the overlay drawer, and its trap with it. */
			Sidebar.releaseFocus()
		}

		Sidebar.element.dataset.sidebarMode = Sidebar.mode(location.pathname)
		/* The server's cookie-based state (CSS-only, desktop push) hands over to the script. */
		delete Sidebar.element.dataset.sidebarSaved

		/* The sidebar persists across navigations, so the current row is re-marked here, not on the server. */
		for (const link of Sidebar.element.querySelectorAll('[data-sidebar-link]')) {
			if (Sidebar.isCurrent(link.getAttribute('href'), location)) {
				link.setAttribute('aria-current', 'page')
			} else {
				link.removeAttribute('aria-current')
			}
		}
	},

	/*
	 * A bare-path link stays current when the URL only adds query parameters or tab sub-paths. The
	 * server row uses the same rule, so a full page load and a client-side navigation agree.
	 */
	isCurrent(href: string | null, url: { pathname: string; search: string }): boolean {
		return (
			href !== null &&
			(href === url.pathname + url.search ||
				href === url.pathname ||
				(href !== '/' && url.pathname.startsWith(`${href}/`)))
		)
	},

	/* A resize keeps the sidebar as the user left it. */
	breakpointSync(): void {
		if (!this.open) {
			return
		}

		if (this.overlay) {
			this.trapFocus()

			return
		}

		this.releaseFocus()
		this.writeOpenCookie()
	},

	scrollSync: {
		scrollTop: 0,
		get element(): HTMLElement {
			const element = document.querySelector<HTMLElement>('[data-slot="sidebar:subscriptions"]')
			invariant(element, 'Sidebar list element not found')

			return element
		},
		beforeSwap(): void {
			this.scrollTop = this.element.scrollTop
		},
		afterSwap(): void {
			this.element.scrollTop = this.scrollTop
		},
	},
}

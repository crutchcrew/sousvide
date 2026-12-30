/* Tablet to desktop, the range in which the header shows its [data-watch-bar] slot. */
const barRange = globalThis.matchMedia('(37.5rem <= width < 62.5rem)')

let tracking = false

/*
 * The focused action, or for a row of an open menu the button of that menu. The menu can't give the
 * focus back itself: CSS has already hidden the place the toolbar leaves, and its button with it.
 */
function focusToKeep(actions: Element): HTMLElement | null {
	const focused = document.activeElement

	if (!(focused instanceof HTMLElement) || !actions.contains(focused)) {
		return null
	}

	const menu = focused.closest(':popover-open')

	return menu
		? actions.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`)
		: focused
}

/*
 * Moves the one actions toolbar, so its islands keep their state: an island that is connected again
 * right away neither unmounts nor hydrates twice. Leaving the document takes an open menu or a modal
 * dialog off the screen but leaves its component open, so the menu is closed and the dialog shown again.
 * It also takes the focus, which `keepFocus` puts back for a page that stays.
 */
function moveActions(target: Element | null, { keepFocus }: { keepFocus: boolean }): void {
	const actions = document.querySelector('[data-watch-actions]')

	if (!actions || !target || actions.parentElement === target) {
		return
	}

	const focused = keepFocus ? focusToKeep(actions) : null

	for (const menu of actions.querySelectorAll(':popover-open')) {
		menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
	}

	const dialogs = actions.querySelectorAll<HTMLDialogElement>('dialog:modal')

	target.append(actions)

	for (const dialog of dialogs) {
		/* Not close(), which would tell the component that the user is done. */
		dialog.removeAttribute('open')
		dialog.showModal()
	}

	focused?.focus({ preventScroll: true })
}

function placeActions(): void {
	moveActions(
		document.querySelector(barRange.matches ? '[data-watch-bar]' : '[data-watch-actions-home]'),
		{ keepFocus: true },
	)
}

/* The header persists across navigations: the toolbar has to leave with its own page. */
function returnActions(): void {
	moveActions(document.querySelector('[data-watch-actions-home]'), { keepFocus: false })
}

function onPageShow(event: PageTransitionEvent): void {
	if (event.persisted) {
		placeActions()
	}
}

export function trackWatchBar(): void {
	if (tracking) {
		return
	}

	tracking = true
	placeActions()
	barRange.addEventListener('change', placeActions)
	document.addEventListener('astro:before-swap', returnActions)
	/* After the swap, not on page-load: the new page is first painted with its actions in the bar. */
	document.addEventListener('astro:after-swap', placeActions)
	window.addEventListener('pageshow', onPageShow)
}

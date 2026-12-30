/* Tablet to desktop, the range in which the actions are in the header's [data-watch-bar] slot. */
const barRange = globalThis.matchMedia('(37.5rem <= width < 62.5rem)')

let tracking = false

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

	for (const menu of actions.querySelectorAll(':popover-open')) {
		menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
	}

	const dialogs = actions.querySelectorAll<HTMLDialogElement>('dialog:modal')

	/* After the menus have closed, which returns the focus from a menu to its button. */
	const focused = document.activeElement

	const restores = keepFocus && focused instanceof HTMLElement && actions.contains(focused)

	target.append(actions)

	for (const dialog of dialogs) {
		/* Not close(), which would tell the component that the user is done. */
		dialog.removeAttribute('open')
		dialog.showModal()
	}

	if (restores) {
		focused.focus({ preventScroll: true })
	}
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

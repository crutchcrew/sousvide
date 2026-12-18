import { navigate } from 'astro:transitions/client'

import {
	PULL_SLOP_PX,
	REFRESH_AT_PX,
	classifyPull,
	pullOffset,
	reachesRefresh,
	refreshesOn,
} from './pull-to-refresh'

/* A pull that starts in a dialog or the drawer belongs to it, not to the page behind. */
const OWN_TOUCHES = 'dialog, [aria-modal="true"], #app-sidebar'

interface Gesture {
	id: number
	x: number
	y: number
	pulling: boolean
	offset: number
}

function getIndicator() {
	return document.querySelector<HTMLElement>('#pull-to-refresh')
}

function show(offset: number, state: 'idle' | 'pulling' | 'armed' | 'refreshing') {
	const indicator = getIndicator()

	if (!indicator) {
		return
	}

	indicator.dataset.state = state
	indicator.style.setProperty('--pull', `${offset}px`)
	indicator.style.setProperty('--pull-progress', `${Math.min(1, offset / REFRESH_AT_PX)}`)
}

/** Whether the touch lands on something that scrolls on its own, so a pull on it is a scroll. */
function startsInScroller(target: EventTarget | null): boolean {
	let element = target instanceof Element ? target : null

	while (element && element !== document.body && element !== document.documentElement) {
		if (element.scrollHeight > element.clientHeight) {
			const { overflowY } = getComputedStyle(element)

			if (overflowY === 'auto' || overflowY === 'scroll') {
				return true
			}
		}

		element = element.parentElement
	}

	return false
}

/**
 * Pull-to-refresh for the installed web app, where the browser's own is off: pulling down from the
 * very top of the page refreshes its content, not the whole app. The refresh is a navigation to the
 * current URL through the router, so the page is fetched and swapped and what persists stays.
 */
export function trackPullToRefresh(): void {
	let gesture: Gesture | null = null
	let refreshing = false

	function release() {
		gesture = null
		show(0, 'idle')
	}

	async function refresh() {
		refreshing = true
		show(REFRESH_AT_PX, 'refreshing')

		try {
			// Without the hash: the router only scrolls to a fragment on the current page and fetches nothing.
			await navigate(location.pathname + location.search, { history: 'replace' })
		} finally {
			refreshing = false
			show(0, 'idle')
		}
	}

	function onTouchStart(event: TouchEvent) {
		// A second finger turns the gesture into something else (a pinch, a two-finger scroll): drop it.
		if (event.touches.length > 1) {
			if (gesture) {
				release()
			}

			return
		}

		const touch = event.touches.item(0)

		if (
			touch === null ||
			refreshing ||
			gesture !== null ||
			!refreshesOn(location.pathname) ||
			window.scrollY > 0 ||
			event.defaultPrevented ||
			// The drawer makes the page behind it inert.
			document.querySelector('main[inert]') !== null ||
			(event.target instanceof Element && event.target.closest(OWN_TOUCHES) !== null) ||
			startsInScroller(event.target)
		) {
			return
		}

		gesture = {
			id: touch.identifier,
			x: touch.clientX,
			y: touch.clientY,
			pulling: false,
			offset: 0,
		}
	}

	function onTouchMove(event: TouchEvent) {
		if (!gesture) {
			return
		}

		const touch = [...event.touches].find(({ identifier }) => identifier === gesture?.id)

		if (!touch || event.touches.length > 1 || window.scrollY > 0) {
			release()

			return
		}

		const dx = touch.clientX - gesture.x
		const dy = touch.clientY - gesture.y

		if (!gesture.pulling) {
			const verdict = classifyPull(dx, dy)

			if (verdict === 'pending') {
				return
			}

			if (verdict === 'ignore') {
				gesture = null

				return
			}

			gesture.pulling = true
		}

		// Back above where the pull began, the finger scrolls the page again.
		if (dy <= PULL_SLOP_PX) {
			release()

			return
		}

		// The page must not rubber-band or scroll under the indicator.
		if (event.cancelable) {
			event.preventDefault()
		}

		gesture.offset = pullOffset(dy)
		show(gesture.offset, reachesRefresh(gesture.offset) ? 'armed' : 'pulling')
	}

	function onTouchEnd(event: TouchEvent) {
		// Another finger lifting must not complete the gesture of the one still down.
		if (
			!gesture ||
			![...event.changedTouches].some(({ identifier }) => identifier === gesture?.id)
		) {
			return
		}

		const { pulling, offset } = gesture

		gesture = null

		if (pulling && reachesRefresh(offset)) {
			// oxlint-disable-next-line eslint/no-void -- A failed refresh falls back to a full page load, and the indicator is reset in `finally`.
			void refresh()
		} else {
			show(0, 'idle')
		}
	}

	document.addEventListener('touchstart', onTouchStart, { passive: true })
	// Not passive: the pull cancels the page's own scrolling.
	document.addEventListener('touchmove', onTouchMove, { passive: false })
	document.addEventListener('touchend', onTouchEnd)
	document.addEventListener('touchcancel', release)
}

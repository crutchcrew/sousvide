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

/** Whether a touch that just landed may start a pull: the page is at its very top and nothing else claims the touch. */
function canPullFrom(event: TouchEvent): boolean {
	return (
		refreshesOn(location.pathname) &&
		window.scrollY <= 0 &&
		!event.defaultPrevented &&
		// The drawer makes the page behind it inert.
		document.querySelector('main[inert]') === null &&
		!(event.target instanceof Element && event.target.closest(OWN_TOUCHES) !== null) &&
		!startsInScroller(event.target)
	)
}

/** Calls `onChange` whenever the top of the page comes on screen or leaves it (and once at the start), if the page has its mark there. */
function watchTop(onChange: (visible: boolean) => void): void {
	const mark = document.querySelector('#pull-to-refresh-top')

	if (mark) {
		onChange(window.scrollY <= 0)
		new IntersectionObserver((entries) => {
			onChange(entries.at(-1)?.isIntersecting ?? true)
		}).observe(mark)
	}
}

/*
 * The `touchmove` listener cancels scrolling, so the browser waits for it before it scrolls anywhere.
 * It is attached only while a pull can happen: with the top of the page on screen, or a gesture in
 * progress. The browser decides at `touchstart` whether a touch can be cancelled, so the listener
 * has to be on before the finger lands, not added by `touchstart`. Not passive for the same reason.
 */
function toggleMoveListener(on: boolean, handler: (event: TouchEvent) => void): void {
	if (on) {
		document.addEventListener('touchmove', handler, { passive: false })
	} else {
		document.removeEventListener('touchmove', handler)
	}
}

/** Holds the indicator while the router refetches the current page, then lets it go and calls `settled`. */
async function reload(settled: () => void): Promise<void> {
	show(REFRESH_AT_PX, 'refreshing')

	try {
		// Without the hash: the router only scrolls to a fragment on the current page and fetches nothing.
		await navigate(location.pathname + location.search, { history: 'replace' })
	} finally {
		show(0, 'idle')
		settled()
	}
}

/**
 * Whether the router has a navigation in flight. While its fetch is out, `location` still names the
 * old page, and a refresh of that page would abort the navigation the user asked for, so no pull
 * starts or completes then. `onStart` runs when a navigation begins.
 */
function watchNavigation(onStart: () => void): () => boolean {
	let pending: AbortSignal | undefined

	document.addEventListener('astro:before-preparation', (event) => {
		pending = event.signal
		onStart()
	})
	document.addEventListener('astro:page-load', () => {
		pending = undefined
	})

	// A fragment navigation can abort preparation without emitting astro:page-load.
	return () => pending?.aborted === false
}

/**
 * Pull-to-refresh for the installed web app, where the browser's own is off: pulling down from the
 * very top of the page refreshes its content, not the whole app. The refresh is a navigation to the
 * current URL through the router, so the page is fetched and swapped and what persists stays.
 */
export function trackPullToRefresh(): void {
	let gesture: Gesture | null = null
	let refreshing = false

	const navigating = watchNavigation(() => {
		release()
	})

	// Whether the top of the page is on screen. Assumed until the observer says otherwise.
	let atTop = true
	let listeningToMoves = false

	// Attached only while a pull can happen; see `toggleMoveListener`.
	function syncMoveListener() {
		const wanted = atTop || gesture !== null

		if (wanted !== listeningToMoves) {
			listeningToMoves = wanted
			toggleMoveListener(wanted, onTouchMove)
		}
	}

	function release() {
		// A touch cancelled with no pull in progress is none of the gesture's business: an indicator
		// that is refreshing is put away when the refresh settles.
		if (!gesture) {
			return
		}

		gesture = null
		show(0, 'idle')
		syncMoveListener()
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

		if (touch === null || refreshing || navigating() || gesture !== null || !canPullFrom(event)) {
			return
		}

		gesture = {
			id: touch.identifier,
			x: touch.clientX,
			y: touch.clientY,
			pulling: false,
			offset: 0,
		}
		syncMoveListener()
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

		const verdict = gesture.pulling ? 'pull' : classifyPull(dx, dy)

		if (verdict === 'pending') {
			return
		}

		// Back above where the pull began, the finger scrolls the page again.
		if (verdict === 'ignore' || dy <= PULL_SLOP_PX) {
			release()

			return
		}

		gesture.pulling = true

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
		syncMoveListener()

		// A navigation can start during the pull, and land on the watch page: both are checked again at the end.
		if (pulling && reachesRefresh(offset) && !navigating() && refreshesOn(location.pathname)) {
			refreshing = true
			// oxlint-disable-next-line eslint/no-void -- A failed refresh falls back to a full page load, and the indicator is reset in `finally`.
			void reload(() => {
				refreshing = false
			})
		} else {
			show(0, 'idle')
		}
	}

	document.addEventListener('touchstart', onTouchStart, { passive: true })
	document.addEventListener('touchend', onTouchEnd)
	document.addEventListener('touchcancel', release)

	// `scrollY` stays the source of truth in the handlers; the mark only decides whether to listen.
	watchTop((visible) => {
		atTop = visible
		syncMoveListener()
	})

	syncMoveListener()
}

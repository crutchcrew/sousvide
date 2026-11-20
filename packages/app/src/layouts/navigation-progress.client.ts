/*
 * Most client-side navigations (prefetched, cached) finish before anyone would notice a
 * bar, so only show it once a navigation has been pending for a moment.
 */
const SHOW_DELAY_MS = 120

// At most one show timer is pending.
const showTimers = new Set<ReturnType<typeof setTimeout>>()

function cancelShow() {
	for (const timer of showTimers) {
		clearTimeout(timer)
	}

	showTimers.clear()
}

function getBar() {
	return document.querySelector<HTMLElement>('#navigation-progress')
}

function start() {
	cancelShow()

	// A navigation that supersedes one still in flight keeps the bar where it is.
	if (getBar()?.dataset.state === 'loading') {
		return
	}

	const timer = setTimeout(() => {
		const bar = getBar()

		if (!bar) {
			return
		}

		// Restarting mid-fade: snap back to zero before growing again.
		bar.dataset.state = 'idle'
		// Reading the layout flushes the style change, so the bar restarts from zero.
		bar.getBoundingClientRect()
		bar.dataset.state = 'loading'
	}, SHOW_DELAY_MS)

	showTimers.add(timer)
}

function finish() {
	cancelShow()
	const bar = getBar()

	if (bar?.dataset.state === 'loading') {
		bar.dataset.state = 'done'
	}
}

/** Shows the bar while a client-side navigation is pending. */
export function trackNavigationProgress(): void {
	document.addEventListener('astro:before-preparation', start)

	document.addEventListener('astro:page-load', finish)

	document.addEventListener('transitionend', (event) => {
		const bar = event.target

		if (bar !== getBar() || !(bar instanceof HTMLElement)) {
			return
		}

		if (event.propertyName === 'opacity' && bar.dataset.state === 'done') {
			bar.dataset.state = 'idle'
		}
	})
}

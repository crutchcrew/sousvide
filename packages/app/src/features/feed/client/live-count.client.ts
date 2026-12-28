import * as v from 'valibot'

import { isLiveCountDue, pageLiveCount } from '#/lib/live-count'
import { exactCount, pluralText } from '#/lib/plural'
import { readPluralMessage } from '#/lib/plural-attribute'

const liveCountResponse = v.object({ count: v.pipe(v.number(), v.integer(), v.minValue(0)) })

/* Counting confirms every live channel upstream, so an open sidebar refreshes at most this often. */
const REFRESH_GAP_MS = 5 * 60_000

/* The tick is shorter than the gap, so an open sidebar is never much staler than the gap. */
const TICK_MS = 60_000

function applyCount(badge: HTMLElement, count: number) {
	const message = readPluralMessage(badge.dataset.liveCountMessage)
	const inputs = exactCount(count, message.locale)

	badge.textContent = inputs.number
	badge.setAttribute('aria-label', pluralText(message, inputs))
	badge.hidden = count === 0
}

/* The badge carries when it was last counted (the island stamps the server's time), so nothing is held elsewhere. A missing stamp means never counted. */
function lastAttemptOf(badge: HTMLElement, now: number): number | null {
	const stamp =
		badge.dataset.liveCountAt === undefined ? Number.NaN : Number(badge.dataset.liveCountAt)

	// A clock running behind the server's must not postpone the next refresh.
	return Number.isFinite(stamp) ? Math.min(stamp, now) : null
}

/* The Live page counted its confirmed streams a moment ago: the badge shows that, not an older memo. */
function applyPageCount() {
	const badge = document.querySelector<HTMLElement>('[data-live-count]')
	const count = pageLiveCount(document.querySelector<HTMLElement>('[data-live-channels]'))

	if (badge && count !== null) {
		applyCount(badge, count)
		badge.dataset.liveCountAt = `${Date.now()}`
	}
}

/**
 * Keeps the sidebar's Live badge fresh. The header persists across navigations, so its server
 * island renders once per full page load. The count is fetched only while the sidebar is open and
 * the tab visible, at most every five minutes: when the sidebar opens, the tab becomes visible,
 * a navigation finishes, and on a slow tick. Call it once: the script runs once and the listeners
 * live as long as the header.
 */
export function trackLiveCount(): void {
	let pending = false

	async function refresh(badge: HTMLElement) {
		pending = true

		const stamp = `${Date.now()}`
		badge.dataset.liveCountAt = stamp

		try {
			const response = await fetch('/api/feed/live-count')

			if (response.ok) {
				const parsed = v.safeParse(liveCountResponse, await response.json())

				/* The header may have been swapped for a fresh one while the request ran, or the Live page may have applied a newer count: either re-stamps the badge, so this answer is stale. */
				const current = document.querySelector<HTMLElement>('[data-live-count]')

				if (parsed.success && current?.dataset.liveCountAt === stamp) {
					applyCount(current, parsed.output.count)
				}
			}
		} catch {
			// A failed refresh keeps the last value.
		} finally {
			pending = false
		}
	}

	function maybeRefresh() {
		const sidebar = document.querySelector<HTMLElement>('#app-sidebar')
		const badge = document.querySelector<HTMLElement>('[data-live-count]')

		// The island loads after the page and a signed-out header has neither element.
		if (
			!badge ||
			pending ||
			sidebar?.dataset.sidebarOpen !== 'true' ||
			document.visibilityState !== 'visible' ||
			!isLiveCountDue(Date.now(), lastAttemptOf(badge, Date.now()), REFRESH_GAP_MS)
		) {
			return
		}

		// oxlint-disable-next-line eslint/no-void -- refresh() never rejects.
		void refresh(badge)
	}

	let observing = false

	/* The sidebar element persists with the header: observe it once, as soon as a page has it. */
	function observeSidebar() {
		const sidebar = document.querySelector<HTMLElement>('#app-sidebar')

		if (observing || !sidebar) {
			return
		}

		observing = true

		new MutationObserver(maybeRefresh).observe(sidebar, {
			attributes: true,
			attributeFilter: ['data-sidebar-open'],
		})
	}

	observeSidebar()

	document.addEventListener('astro:page-load', () => {
		observeSidebar()
		applyPageCount()
		maybeRefresh()
	})

	document.addEventListener('visibilitychange', maybeRefresh)
	setInterval(maybeRefresh, TICK_MS)
}

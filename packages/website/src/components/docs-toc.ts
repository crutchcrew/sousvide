/*
 * Scroll-spy for the "On this page" lists: the topmost heading in view is the current one. Both
 * the column and the disclosure list are marked, so the one on screen is right. The heading ids
 * come from the table of contents' own links.
 */

const ROOT_MARGIN = '-80px 0px -65% 0px'

function currentLinks(): HTMLAnchorElement[] {
	return [...document.querySelectorAll<HTMLAnchorElement>('[data-toc] a[href^="#"]')]
}

function mark(id: string | undefined): void {
	for (const link of currentLinks()) {
		if (id !== undefined && link.hash === `#${id}`) {
			link.setAttribute('aria-current', 'location')
		} else {
			link.removeAttribute('aria-current')
		}
	}
}

interface SpyState {
	last?: string
}

function observe(): void {
	const ids = new Set(currentLinks().map((link) => decodeURIComponent(link.hash.slice(1))))

	const headings = [...ids].flatMap((id) => {
		const heading = document.querySelector(`#${CSS.escape(id)}`)

		return heading ? [heading] : []
	})

	if (headings.length === 0) {
		return
	}

	const visible = new Set<Element>()
	const state: SpyState = {}

	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) {
					visible.add(entry.target)
				} else {
					visible.delete(entry.target)
				}
			}

			// The topmost visible heading wins; between headings the last one stays current.
			state.last = headings.find((heading) => visible.has(heading))?.id ?? state.last
			mark(state.last)
		},
		{ rootMargin: ROOT_MARGIN },
	)

	for (const heading of headings) {
		observer.observe(heading)
	}

	document.addEventListener(
		'astro:before-swap',
		() => {
			observer.disconnect()
		},
		{ once: true },
	)
}

/** Starts the scroll-spy for this page, and again after each client-side navigation. */
export function initTocSpy(): void {
	observe()
	document.addEventListener('astro:page-load', observe)
}

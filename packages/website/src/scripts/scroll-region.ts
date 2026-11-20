/*
 * A region that scrolls sideways is a keyboard stop with its scroll hint as its description, but
 * only while it actually overflows: where the whole table fits there is nothing to scroll, so no
 * extra tab stop and no hint is announced. The markup starts focusable, so without this script the
 * table can still be scrolled from the keyboard. The hint's id is the region's `data-scroll-region`.
 */
function sync(region: HTMLElement, hintId: string): void {
	if (region.scrollWidth > region.clientWidth) {
		region.tabIndex = 0
		region.setAttribute('aria-describedby', hintId)
	} else {
		region.removeAttribute('tabindex')
		region.removeAttribute('aria-describedby')
	}
}

export function initScrollRegions(): void {
	for (const region of document.querySelectorAll<HTMLElement>('[data-scroll-region]')) {
		const hintId = region.dataset.scrollRegion

		if (hintId === undefined) {
			continue
		}

		sync(region, hintId)

		new ResizeObserver(() => {
			sync(region, hintId)
		}).observe(region)
	}
}

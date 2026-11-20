/*
 * Rival column spotlight on /compare: clicking any rival header highlights that project next to
 * sousvide and mutes the other rivals' text cleanly. Clicking again or pressing Escape inside the
 * matrix clears the filter. Below 390 px, where sousvide itself scrolls out of view, the header
 * buttons stay disabled as plain text.
 */

function setSpotlight(matrix: HTMLElement, col: string | null): void {
	if (col === null) {
		delete matrix.dataset.spotlight
	} else {
		matrix.dataset.spotlight = col
	}

	for (const button of matrix.querySelectorAll<HTMLButtonElement>('[data-rival-toggle]')) {
		button.setAttribute('aria-pressed', String(button.dataset.rivalCol === col))
	}
}

function scrollRivalIntoView(th: HTMLElement): void {
	const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches
		? 'auto'
		: 'smooth'

	th.scrollIntoView({ behavior, block: 'nearest', inline: 'start' })
}

function isClippedInWrap(wrap: HTMLElement, th: HTMLElement): boolean {
	const wrapRect = wrap.getBoundingClientRect()
	const thRect = th.getBoundingClientRect()
	const paddingLeft = getComputedStyle(wrap).scrollPaddingLeft
	const stickyOffset = Number(paddingLeft.replace(/px$/u, '')) || 0

	return thRect.left < wrapRect.left + stickyOffset - 1 || thRect.right > wrapRect.right + 1
}

export function initCompareSpotlight(): void {
	const found = document.querySelector<HTMLElement>('[data-compare-matrix]')

	if (!found) {
		return
	}

	const matrix = found
	const wrap = matrix.querySelector<HTMLElement>('.table-wrap')
	const buttons = [...matrix.querySelectorAll<HTMLButtonElement>('[data-rival-toggle]')]
	const tooNarrow = matchMedia('(max-width: 389px)')

	function syncEnabled(): void {
		const disabled = tooNarrow.matches

		// Disabling the focused toggle would drop focus to the page: hand it to the scroll region.
		if (disabled && buttons.some((button) => button === document.activeElement)) {
			wrap?.focus({ preventScroll: true })
		}

		for (const button of buttons) {
			button.disabled = disabled
		}

		if (disabled && matrix.dataset.spotlight !== undefined) {
			setSpotlight(matrix, null)
		}
	}

	matrix.addEventListener('click', (event) => {
		const button =
			event.target instanceof Element
				? event.target.closest<HTMLButtonElement>('[data-rival-toggle]')
				: null

		if (!button || button.disabled) {
			return
		}

		const col = button.dataset.rivalCol ?? null
		const next = matrix.dataset.spotlight === col ? null : col

		setSpotlight(matrix, next)

		if (next !== null && wrap && wrap.scrollWidth > wrap.clientWidth) {
			const th = button.closest('th')

			if (th) {
				scrollRivalIntoView(th)
			}
		}
	})

	matrix.addEventListener('focusin', (event) => {
		if (!wrap || wrap.scrollWidth <= wrap.clientWidth) {
			return
		}

		const button =
			event.target instanceof Element
				? event.target.closest<HTMLButtonElement>('[data-rival-toggle]')
				: null

		if (!button || button.disabled) {
			return
		}

		const th = button.closest('th')

		if (th && isClippedInWrap(wrap, th)) {
			scrollRivalIntoView(th)
		}
	})

	matrix.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && matrix.dataset.spotlight !== undefined) {
			setSpotlight(matrix, null)
		}
	})

	tooNarrow.addEventListener('change', syncEnabled)
	syncEnabled()
}

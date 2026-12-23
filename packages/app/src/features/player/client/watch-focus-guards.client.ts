function startsInScroller(target: Element): boolean {
	for (
		let element: Element | null = target;
		element && element !== document.body;
		element = element.parentElement
	) {
		if (element.scrollHeight > element.clientHeight) {
			const { overflowY } = getComputedStyle(element)

			if (overflowY === 'auto' || overflowY === 'scroll') {
				return true
			}
		}
	}

	return false
}

export function hasSelection(): boolean {
	return getSelection()?.isCollapsed === false
}

export function isFullscreen(): boolean {
	return (
		Boolean(document.fullscreenElement) ||
		document.querySelector('[data-inpage="true"], [data-watch-player] [data-fullscreen="true"]') !==
			null
	)
}

export function isBlocked(target: EventTarget | null): boolean {
	return (
		isFullscreen() ||
		document.querySelector('main[inert]') !== null ||
		hasSelection() ||
		(target instanceof Element &&
			(target.closest(
				'dialog, [aria-modal="true"], [role="menu"], #app-sidebar, input, textarea, select, [contenteditable]:not([contenteditable="false"])',
			) !== null ||
				startsInScroller(target)))
	)
}

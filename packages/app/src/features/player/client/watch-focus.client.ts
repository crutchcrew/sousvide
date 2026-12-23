import {
	classifyFocusDrag,
	type FocusRegion,
	focusDragDirection,
	focusProgress,
	type WatchFocusState,
} from './watch-focus'
import { hasSelection, isBlocked, isFullscreen } from './watch-focus-guards.client'

interface Gesture {
	page: HTMLElement
	direction: 'down' | 'up'
	id: number
	target: EventTarget
	x: number
	y: number
	progress: number
	pulling: boolean
}

let tracking = false

let observer: IntersectionObserver | undefined

let atTop = false

let gesture: Gesture | null = null

function watchPage(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[data-watch-focus]')
}

function setFocus(page: HTMLElement, state: WatchFocusState, progress?: number): void {
	page.dataset.watchFocus = state

	if (progress === undefined) {
		page.style.removeProperty('--watch-focus-progress')
	} else {
		page.style.setProperty('--watch-focus-progress', `${progress}`)
	}
}

function regionOf(target: EventTarget | null, page: HTMLElement): FocusRegion {
	if (!(target instanceof Element) || !page.contains(target)) {
		return 'outside'
	}

	if (target.closest('[data-watch-player]')) {
		return 'player'
	}

	if (target.closest('[data-watch-focus-exit]')) {
		return 'exit'
	}

	return target.closest('[data-watch-focus-backdrop]') ? 'backdrop' : 'content'
}

function endGesture(): void {
	gesture = null

	if (!atTop) {
		document.removeEventListener('touchmove', onTouchMove)
	}
}

function setAtTop(visible: boolean): void {
	atTop = visible

	if (atTop) {
		document.addEventListener('touchmove', onTouchMove, { passive: false })
	} else if (!gesture) {
		document.removeEventListener('touchmove', onTouchMove)
	}
}

function observeTop(): void {
	const top = document.querySelector('#pull-to-refresh-top')

	if (!top || !watchPage() || observer) {
		return
	}

	// The first touch can land before the observer reports the document-top marker.
	setAtTop(scrollY <= 0)
	observer = new IntersectionObserver((entries, source) => {
		if (source === observer) {
			setAtTop(entries.at(-1)?.isIntersecting ?? false)
		}
	})
	observer.observe(top)
}

function beforeSwap(): void {
	observer?.disconnect()
	observer = undefined
	atTop = false
	reset()
}

function drop(): void {
	const page = watchPage()

	if (page === gesture?.page && page.dataset.watchFocus === 'pulling') {
		setFocus(page, 'off')
	}

	endGesture()
}

function reset(): void {
	endGesture()
	const page = watchPage()

	if (page) {
		setFocus(page, 'off')
	}
}

function leave(page: HTMLElement): void {
	endGesture()
	setFocus(page, 'off')
	page
		.querySelector<HTMLElement>('[data-watch-player] [role="region"]')
		?.focus({ preventScroll: true })
}

function onTouchStart(event: TouchEvent): void {
	// A detached touch target can keep the previous touchend from reaching the document.
	if (gesture) {
		drop()
	}

	if (event.touches.length !== 1) {
		return
	}

	const page = watchPage()
	const state = page?.dataset.watchFocus
	const touch = event.touches.item(0)

	if (!page || (state !== 'off' && state !== 'on') || !touch) {
		return
	}

	const region = regionOf(event.target, page)

	const direction = focusDragDirection({
		region,
		state,
		scrollY,
		touches: event.touches.length,
		defaultPrevented: event.defaultPrevented,
		blocked: (region === 'content' || region === 'backdrop') && isBlocked(event.target),
	})

	if (direction) {
		gesture = {
			page,
			direction,
			id: touch.identifier,
			target: touch.target,
			x: touch.clientX,
			y: touch.clientY,
			progress: 0,
			pulling: false,
		}
	}
}

function onTouchMove(event: TouchEvent): void {
	if (!gesture) {
		return
	}

	const page = watchPage()
	const touch = event.touches.item(0)

	if (
		page !== gesture.page ||
		event.touches.length !== 1 ||
		touch?.identifier !== gesture.id ||
		touch.target !== gesture.target ||
		(gesture.direction === 'down' && scrollY > 0) ||
		hasSelection() ||
		isFullscreen()
	) {
		drop()

		return
	}

	const dy = touch.clientY - gesture.y

	if (!gesture.pulling) {
		const verdict = classifyFocusDrag(touch.clientX - gesture.x, dy, gesture.direction)

		if (verdict === 'pending') {
			return
		}

		if (verdict === 'ignore' || !event.cancelable) {
			drop()

			return
		}

		gesture.pulling = true
	}

	if (event.cancelable) {
		event.preventDefault()
	}

	gesture.progress = focusProgress(dy, gesture.direction)

	if (gesture.direction === 'down') {
		setFocus(page, 'pulling', gesture.progress)
	}
}

function onTouchEnd(event: TouchEvent): void {
	const page = watchPage()
	const touch = event.changedTouches.item(0)

	if (
		page === gesture?.page &&
		event.touches.length === 0 &&
		touch?.identifier === gesture.id &&
		touch.target === gesture.target &&
		gesture.progress === 1 &&
		!isFullscreen()
	) {
		if (gesture.direction === 'up') {
			leave(page)

			return
		}

		if (scrollY <= 0) {
			endGesture()
			setFocus(page, 'on', 1)

			return
		}
	}

	drop()
}

function onPageShow(event: PageTransitionEvent): void {
	if (event.persisted) {
		reset()
	}
}

function onClick(event: MouseEvent): void {
	const page = watchPage()

	if (
		page?.dataset.watchFocus === 'on' &&
		regionOf(event.target, page) === 'exit' &&
		!isFullscreen()
	) {
		leave(page)
	}
}

function onKeyDown(event: KeyboardEvent): void {
	const page = watchPage()

	if (
		page?.dataset.watchFocus === 'on' &&
		event.key === 'Escape' &&
		!event.defaultPrevented &&
		!isFullscreen() &&
		// Closed popover menus stay mounted, so they must not capture Escape.
		!document.querySelector('dialog[open], [role="menu"]:is(:popover-open, :not([popover]))')
	) {
		leave(page)
	}
}

export function trackWatchFocus(): void {
	if (tracking) {
		return
	}

	tracking = true
	document.addEventListener('touchstart', onTouchStart, { passive: true })
	observeTop()
	document.addEventListener('astro:page-load', observeTop)
	document.addEventListener('touchend', onTouchEnd)
	document.addEventListener('touchcancel', drop)
	document.addEventListener('astro:before-swap', beforeSwap)
	window.addEventListener('pageshow', onPageShow)
	document.addEventListener('click', onClick)
	document.addEventListener('keydown', onKeyDown)
}

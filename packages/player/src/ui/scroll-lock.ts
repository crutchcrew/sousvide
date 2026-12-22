/**
 * Keeps the page from scrolling behind the in-page fullscreen: `overflow: hidden` on `<html>`.
 * Returns the release, which puts the previous overflow and the scroll position back.
 */
export function lockPageScroll(): () => void {
	const { documentElement } = document
	const { overflow } = documentElement.style
	const { scrollX, scrollY } = globalThis

	documentElement.style.overflow = 'hidden'

	return () => {
		documentElement.style.overflow = overflow
		globalThis.scrollTo(scrollX, scrollY)
	}
}

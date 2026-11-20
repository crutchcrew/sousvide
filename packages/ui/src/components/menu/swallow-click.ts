/**
 * Swallow the click that follows the pointerdown that dismissed the menu. Returns the cleanup
 * that stops swallowing.
 */
export function swallowClick(): () => void {
	function stop(event: Event) {
		event.stopPropagation()
		event.preventDefault()
		off()
	}

	function off() {
		document.removeEventListener('click', stop, true)
		document.removeEventListener('pointerdown', off, true)
		document.removeEventListener('keydown', off, true)
	}

	document.addEventListener('click', stop, true)
	document.addEventListener('pointerdown', off, true)
	document.addEventListener('keydown', off, true)

	return off
}

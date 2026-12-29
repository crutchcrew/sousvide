/**
 * Keeps the heading, the tab title and the OS media controls on one title: DeArrow's, or the
 * original when there is no other or the viewer asked for it. Returns what a rename calls.
 */
export function followTitle(heading: Element): (original: string) => void {
	const toggle = document.querySelector<HTMLElement>('[data-original-title]')
	const rendered = heading.textContent.trim()
	let original = toggle?.dataset.originalTitle ?? rendered

	// The tab title is the title plus the layout's suffix, which every change keeps. Read from the
	// element: `document.title` collapses the spaces that `rendered` still has.
	const tabTitle = document.querySelector('title')?.textContent ?? ''

	const suffix = rendered && tabTitle.startsWith(rendered) ? tabTitle.slice(rendered.length) : null

	function show() {
		const title = toggle?.ariaPressed === 'false' ? rendered : original

		heading.textContent = title

		if (suffix !== null) {
			document.title = title + suffix
		}

		if ('mediaSession' in navigator) {
			navigator.mediaSession.metadata = new MediaMetadata({ title })
		}
	}

	toggle?.addEventListener('click', () => {
		toggle.ariaPressed = toggle.ariaPressed === 'true' ? 'false' : 'true'
		show()
	})

	show()

	return (latest) => {
		if (latest !== original) {
			original = latest
			show()
		}
	}
}

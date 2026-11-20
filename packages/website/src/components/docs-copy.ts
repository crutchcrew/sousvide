/*
 * Copy-to-clipboard for every `[data-copy]` button on the page: code blocks, the landing page's
 * command line and anything else that names its text. One delegated listener, so it works for
 * markup rendered from Markdown and survives page swaps. `navigator.clipboard` is missing on
 * insecure origins and may be denied; then the button simply keeps its state.
 */

const RESET_MS = 1600

interface LiveState {
	region?: HTMLElement
	started?: boolean
}

const live: LiveState = {}

/* One polite status for all buttons, so a screen reader hears "Copied" without moving focus. */
function announce(message: string): void {
	const region = live.region?.isConnected === true ? live.region : document.createElement('div')

	if (!region.isConnected) {
		region.setAttribute('role', 'status')
		region.className = 'sr-only'
		document.body.append(region)
		live.region = region
	}

	region.textContent = ''

	// A changed text node is what makes a live region speak; clearing first repeats a repeated message.
	requestAnimationFrame(() => {
		region.textContent = message
	})
}

/* The text a button copies: the `pre` of its code block, a named element, or its own `data-copy-text`. */
function textOf(button: HTMLElement): string | undefined {
	const inline = button.dataset.copyText

	if (inline !== undefined) {
		return inline
	}

	const target = button.dataset.copyTarget

	const element =
		target === undefined
			? button.closest('figure')?.querySelector('pre, code')
			: document.querySelector(`#${CSS.escape(target)}`)

	return element?.textContent ?? undefined
}

async function copy(button: HTMLElement): Promise<void> {
	const text = textOf(button)

	if (text === undefined || !('clipboard' in navigator)) {
		return
	}

	try {
		await navigator.clipboard.writeText(text.replace(/\n$/u, ''))
	} catch {
		return
	}

	button.dataset.copied = 'true'
	announce(button.dataset.copiedMessage ?? '')

	setTimeout(() => {
		delete button.dataset.copied
	}, RESET_MS)
}

/** Starts the delegated click listener; calling it twice is harmless. */
export function initCopyButtons(): void {
	if (live.started === true) {
		return
	}

	live.started = true

	document.addEventListener('click', (event) => {
		const button =
			event.target instanceof Element ? event.target.closest<HTMLElement>('[data-copy]') : null

		if (button) {
			copy(button).catch(() => 0)
		}
	})
}

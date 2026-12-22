import * as v from 'valibot'

const SEEK_EVENT = 'sousvide:seek'

const seekDetail = v.object({ seconds: v.pipe(v.number(), v.finite(), v.minValue(0)) })

/**
 * Asks the page's player to jump to `seconds`. The comments section and the player are separate
 * features that may not import each other, so they meet on a DOM event instead.
 */
export function seekPlayer(seconds: number, target: EventTarget = document): void {
	target.dispatchEvent(new CustomEvent(SEEK_EVENT, { detail: { seconds } }))
}

/**
 * The click handler of a timestamp link such as `/watch?v=<id>&t=90`: a plain primary click seeks the
 * page's player instead of navigating. A modified click (new tab, new window, download) keeps the
 * link's own behavior. Returns whether it asked for the seek.
 */
export function seekOnPlainClick(
	event: Pick<
		MouseEvent,
		'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'preventDefault'
	>,
	seconds: number,
	target: EventTarget = document,
): boolean {
	if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
		return false
	}

	event.preventDefault()
	seekPlayer(seconds, target)

	return true
}

/** Listens for `seekPlayer`. Returns the remover. */
export function onPlayerSeek(
	handler: (seconds: number) => void,
	target: EventTarget = document,
): () => void {
	// oxlint-disable-next-line eslint/func-style
	const listener = (event: Event) => {
		// Anyone can dispatch the event, so a bad detail must not reach `currentTime`.
		if (!(event instanceof CustomEvent)) {
			return
		}

		const detail = v.safeParse(seekDetail, event.detail)

		if (detail.success) {
			handler(detail.output.seconds)
		}
	}

	target.addEventListener(SEEK_EVENT, listener)

	return () => {
		target.removeEventListener(SEEK_EVENT, listener)
	}
}

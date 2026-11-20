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

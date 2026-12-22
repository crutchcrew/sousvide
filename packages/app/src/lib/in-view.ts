import type { Attachment } from 'svelte/attachments'

type ObserverEntry = Pick<IntersectionObserverEntry, 'isIntersecting'>

/** The part of `IntersectionObserver` used here, so a spec can hand in a fake. */
type ObserverClass = new (
	callback: (entries: ObserverEntry[]) => void,
	options?: { rootMargin?: string },
) => Pick<IntersectionObserver, 'observe' | 'disconnect'>

interface InViewOptions {
	/** Grows the viewport so loading starts just before the node scrolls in. */
	rootMargin?: string
	Observer?: ObserverClass
}

/**
 * Calls `callback` once, the first time `node` comes into view (or near it), then stops watching.
 * It never runs during the call itself, so nothing loads in the initial render. Returns a cleanup
 * that stops watching early.
 */
export function whenInView(
	node: Element,
	callback: () => void,
	{ rootMargin = '0px 0px 400px 0px', Observer = IntersectionObserver }: InViewOptions = {},
): () => void {
	let fired = false

	const observer = new Observer(
		(entries) => {
			if (!fired && entries.some((entry) => entry.isIntersecting)) {
				fired = true
				observer.disconnect()
				callback()
			}
		},
		{ rootMargin },
	)

	observer.observe(node)

	return () => {
		observer.disconnect()
	}
}

/** `whenInView` as a Svelte attachment: `<section {@attach inView(load)}>`. */
export function inView(callback: () => void, options?: InViewOptions): Attachment {
	return (node) => whenInView(node, callback, options)
}

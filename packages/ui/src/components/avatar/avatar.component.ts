declare global {
	interface HTMLElementTagNameMap {
		'sv-avatar-image': AvatarImage
	}
}

/**
 * Fades an avatar's server-rendered `<img>` in once it has loaded, so the initials underneath show
 * while it loads and stay when it fails. Light DOM, because the markup comes
 * from the server; the element only adds a `:state(loaded)` for CSS to read.
 */
export class AvatarImage extends HTMLElement {
	readonly #internals = this.attachInternals()

	#listeners: AbortController | undefined

	public connectedCallback(): void {
		const image = this.querySelector('img')

		if (!image) {
			return
		}

		this.#listeners = new AbortController()

		const options = { signal: this.#listeners.signal }

		const update = (): void => {
			this.#update(image)
		}

		/*
		 * `load` fires again when the browser picks another `srcset` candidate, so the state
		 * follows the latest one rather than the first.
		 */
		image.addEventListener('load', update, options)
		image.addEventListener('error', update, options)

		// The image may have settled before this element was defined, or while it was detached.
		if (image.complete) {
			update()
		}
	}

	public disconnectedCallback(): void {
		this.#listeners?.abort()
	}

	#update(image: HTMLImageElement): void {
		if (image.naturalWidth > 0) {
			this.#internals.states.add('loaded')
		} else {
			this.#internals.states.delete('loaded')
		}
	}
}

// Astro bundles this once per page, but a second copy of the package must not throw on define.
if (!customElements.get('sv-avatar-image')) {
	customElements.define('sv-avatar-image', AvatarImage)
}

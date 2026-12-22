/* Runs once, before anything else: records the media source and how the host element is moved. */

if (!('spike' in globalThis)) {
	const options = new URLSearchParams(location.search)

	const spike = {
		options,
		// Browsers without moveBefore take Astro's detach/reattach path; `?moveBefore=off` forces it elsewhere.
		nativeMoveBefore: 'moveBefore' in Element.prototype,
		detaches: 0,
		atomicMoves: 0,
		/** @type {{ type: string, source: MediaSource }[]} */
		sources: [],
		/** @type {[number, string][]} */
		events: [],
	}

	Object.assign(globalThis, { spike })

	if (options.get('moveBefore') === 'off') {
		for (const type of [Element, Document, DocumentFragment]) {
			Reflect.deleteProperty(type.prototype, 'moveBefore')
		}
	}

	customElements.define(
		'move-probe',
		class extends HTMLElement {
			// Called instead of the disconnected/connected pair for an atomic moveBefore.
			// oxlint-disable-next-line eslint/class-methods-use-this -- a custom element callback
			connectedMoveCallback() {
				spike.atomicMoves += 1
			}

			disconnectedCallback() {
				// The next page's empty copy of the host is removed on every swap too; only the live one counts.
				if (this.querySelector('video')) {
					spike.detaches += 1
				}
			}
		},
	)

	for (const type of ['MediaSource', 'ManagedMediaSource']) {
		/** @type {typeof MediaSource | undefined} */
		// oxlint-disable-next-line typescript/no-unsafe-assignment -- TypeScript doesn't know ManagedMediaSource
		const Native = Object.getOwnPropertyDescriptor(globalThis, type)?.value

		if (Native !== undefined) {
			const Recorded = class extends Native {
				constructor() {
					super()
					spike.sources.push({ type, source: this })

					for (const name of [
						'sourceopen',
						'sourceended',
						'sourceclose',
						'startstreaming',
						'endstreaming',
					]) {
						this.addEventListener(name, () => {
							spike.events.push([Math.round(performance.now()), name])
						})
					}
				}
			}

			Reflect.set(globalThis, type, Recorded)
		}
	}
}

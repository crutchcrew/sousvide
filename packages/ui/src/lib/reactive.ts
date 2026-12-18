import { createSubscriber } from 'svelte/reactivity'

/**
 * Wraps `initial` so each key reads and writes like a plain property but is reactive for Svelte
 * components. Runes compile only in `*.svelte.ts`, so this plain `.ts` module gives each key its own
 * `createSubscriber`: a read inside an effect or template subscribes to that key alone, and a write
 * that changes the value notifies just its readers.
 */
export function reactive<T extends object>(initial: T): T {
	const state = { ...initial }
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const result = {} as T

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	for (const key of Object.keys(initial) as (keyof T)[]) {
		let notify: (() => void) | undefined

		const subscribe = createSubscriber((update) => {
			notify = update

			return () => (notify = undefined)
		})

		Object.defineProperty(result, key, {
			get() {
				subscribe()

				return state[key]
			},
			set(value: T[keyof T]) {
				if (Object.is(state[key], value)) {
					return
				}

				state[key] = value
				notify?.()
			},
		})
	}

	return result
}

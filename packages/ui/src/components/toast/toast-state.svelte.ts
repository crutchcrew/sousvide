/*
 * The toast queue. Islands call `toast()` directly; page scripts without a module import dispatch
 * `new CustomEvent('toast', { detail: { message } })` on `document` and the `Toaster` picks it up.
 */

/* Return `false` to keep the toast (so the user can retry, or navigation is cancelled). */
type ToastActionHandler = () => boolean | undefined | Promise<boolean | undefined>

/* An action is a link, a button, or both; it can't be empty. */
type ToastAction = { label: string } & (
	| { href: string; onclick?: ToastActionHandler }
	| { href?: null; onclick: ToastActionHandler }
)

interface ToastOptions {
	message: string
	action?: ToastAction | null
	/** Milliseconds before the toast dismisses itself. */
	duration?: number
}

export interface ToastItem extends ToastOptions {
	id: number
}

const DEFAULT_DURATION = 5000

class ToastState {
	public items = $state.raw<ToastItem[]>([])
	readonly #timers = new Map<
		number,
		{ timer: ReturnType<typeof setTimeout> | null; startedAt: number; remaining: number }
	>()
	#nextId = 0

	public add({ duration = DEFAULT_DURATION, ...options }: ToastOptions): number {
		this.#nextId += 1
		const { items } = this
		const id = this.#nextId
		this.items = [...items, { ...options, duration, id }]
		this.#timers.set(id, { timer: null, startedAt: 0, remaining: duration })
		this.#schedule(id)

		return id
	}

	public pause(id: number): void {
		const timer = this.#timers.get(id)

		if (!timer || timer.timer === null) {
			return
		}

		clearTimeout(timer.timer)
		timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt))
		timer.timer = null
	}

	public resume(id: number): void {
		const timer = this.#timers.get(id)

		if (timer?.timer === null) {
			this.#schedule(id)
		}
	}

	public dismiss(id: number): void {
		const timer = this.#timers.get(id)

		if (timer?.timer) {
			clearTimeout(timer.timer)
		}

		this.#timers.delete(id)
		this.items = this.items.filter((item) => item.id !== id)
	}

	#schedule(id: number): void {
		const timer = this.#timers.get(id)

		if (!timer) {
			return
		}

		timer.startedAt = Date.now()
		timer.timer = setTimeout(() => {
			this.dismiss(id)
		}, timer.remaining)
	}
}

export const toasts = new ToastState()

export function toast(options: ToastOptions): number {
	return toasts.add(options)
}

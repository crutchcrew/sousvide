import { getContext, setContext, tick, type Snippet } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'

import { swallowsOutsideClick } from './outside-press'
import { swallowClick } from './swallow-click'

interface View {
	title: string
	children: Snippet
}

/* Embedded controls take part in row navigation, keeping their own horizontal keys. */
const ITEMS =
	'[role^="menuitem"]:not([aria-disabled="true"]), input[type="range"]:not(:disabled), [data-slot="menu-control"] :is(button, input, select):not(:disabled):not([aria-disabled="true"])'

const key = Symbol('menu')

/**
 * Shared state of one menu: open flag, anchor and panel elements, the drill-down path with its
 * registered sub views, and outside-dismissal.
 */
class MenuState {
	/** Ids of the entered subs, innermost last. Empty means the root view. */
	public path = $state.raw<string[]>([])
	/** Sub views by id. Kept (not removed on unmount) until the menu closes, so entering a sub
	 * doesn't drop the registrations of the view it replaced. */
	public views = new SvelteMap<string, View>()
	public panel = $state<HTMLElement | null>(null)
	public trigger = $state<HTMLElement | null>(null)
	/** Overrides the trigger as the element the panel is positioned against. */
	public anchor = $state<HTMLElement | null>(null)
	/** Whether the menu was opened with the keyboard: then the first row is focused. */
	public keyboard = false
	/** How the content is presented; rows size themselves from it (44px touch rows in a sheet). */
	public layout = $state<'popover' | 'sheet'>('popover')
	/** A press outside only closes the menu: its click doesn't reach what was pressed. */
	public swallowOutsideClick = false
	readonly #get: () => boolean
	readonly #set: (open: boolean) => void
	#unswallow: (() => void) | undefined

	public constructor(get: () => boolean, set: (open: boolean) => void) {
		this.#get = get
		this.#set = set
	}

	public get open() {
		return this.#get()
	}

	public get view() {
		const id = this.path.at(-1)

		return id === undefined ? undefined : this.views.get(id)
	}

	public get anchorEl() {
		return this.anchor ?? this.trigger
	}

	public show(keyboard: boolean) {
		this.keyboard = keyboard
		this.#set(true)
	}

	public close() {
		// Give focus back before the panel hides, so it doesn't fall on <body>.
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (this.panel?.contains(document.activeElement)) {
			this.anchorEl?.focus()
		}

		this.#set(false)
	}

	public toggle(keyboard: boolean) {
		if (this.open) {
			this.close()
		} else {
			this.show(keyboard)
		}
	}

	public items() {
		/* A row hidden by CSS (the ambient light toggle on a light page) can't take focus, so arrow keys skip it. */
		return [...(this.panel?.querySelectorAll<HTMLElement>(ITEMS) ?? [])].filter((item) =>
			item.checkVisibility(),
		)
	}

	/** Focus the checked radio row (the current choice), else the first row (after the back row inside a sub). */
	public focusInitial() {
		const items = this.items()

		/* Only radios: a checked checkbox is a toggle, not a choice to land on (it would skip the sliders above it). */
		const checked = items.find(
			(item) =>
				item.getAttribute('role') === 'menuitemradio' &&
				item.getAttribute('aria-checked') === 'true',
		)

		// oxlint-disable-next-line typescript/no-unnecessary-condition
		;(checked ?? items[this.path.length > 0 ? 1 : 0] ?? items[0] ?? this.panel)?.focus()
	}

	/** Move focus by `step` rows (wrapping), or to the first/last one. */
	public move(step: 1 | -1 | 'first' | 'last') {
		const items = this.items()

		if (items.length === 0) {
			return
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const current = items.indexOf(document.activeElement as HTMLElement)

		const next =
			// oxlint-disable-next-line eslint/no-nested-ternary
			step === 'first'
				? 0
				: // oxlint-disable-next-line eslint/no-nested-ternary
					step === 'last'
					? items.length - 1
					: // oxlint-disable-next-line eslint/no-nested-ternary
						current === -1
						? // oxlint-disable-next-line unicorn/no-nested-ternary
							step === 1
							? 0
							: items.length - 1
						: (current + step + items.length) % items.length

		items[next]?.focus()
	}

	public async enter(next: string[]) {
		// Park focus on the panel so removing the focused row can't drop it on <body>.
		this.panel?.focus()
		this.path = next
		await tick()
		this.focusInitial()
	}

	// oxlint-disable-next-line typescript/promise-function-async
	public back = () => this.enter(this.path.slice(0, -1))

	// oxlint-disable-next-line eslint/max-statements
	public onKeydown = (event: KeyboardEvent) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const target = event.target as HTMLElement

		if (
			target.closest('[data-slot="menu-control"]') &&
			['ArrowLeft', 'ArrowRight', 'Home', 'End', ' '].includes(event.key)
		) {
			return
		}

		switch (event.key) {
			case 'ArrowDown': {
				this.move(1)
				break
			}

			case 'ArrowUp': {
				this.move(-1)
				break
			}

			case 'Home': {
				this.move('first')
				break
			}

			case 'End': {
				this.move('last')
				break
			}

			case 'ArrowRight': {
				if (target.getAttribute('aria-haspopup') !== 'menu') {
					return
				}

				target.click()
				break
			}

			case 'ArrowLeft': {
				if (this.path.length === 0) {
					return
				}

				// oxlint-disable-next-line eslint/no-void
				void this.back()
				break
			}

			case 'Escape': {
				if (this.path.length > 0) {
					// oxlint-disable-next-line eslint/no-void
					void this.back()
				} else {
					this.close()
				}

				break
			}

			case ' ': {
				// Links activate on Enter only; the menu spec wants Space too.
				if (!(target instanceof HTMLAnchorElement)) {
					return
				}

				target.click()
				break
			}

			case 'Tab': {
				// Let the browser move focus on from the anchor.
				this.close()

				return
			}

			default: {
				return
			}
		}

		event.preventDefault()
		event.stopPropagation()
	}

	#withinPanel({ clientX, clientY }: PointerEvent) {
		const rect = this.panel?.getBoundingClientRect()

		return (
			rect !== undefined &&
			clientX >= rect.left &&
			clientX <= rect.right &&
			clientY >= rect.top &&
			clientY <= rect.bottom
		)
	}

	/** Install the outside-dismissal while the menu is open. Returns the cleanup that resets the menu. */
	public listen() {
		const onDown = (event: PointerEvent) => {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const target = event.target as Node

			/* A sheet's backdrop is its ::backdrop, which targets the panel itself: a press on the panel outside its box is
			 * a press on the scrim. */
			const onBackdrop = target === this.panel && !this.#withinPanel(event)

			// oxlint-disable-next-line typescript/strict-boolean-expressions
			if ((this.panel?.contains(target) && !onBackdrop) || this.anchorEl?.contains(target)) {
				return
			}

			this.close()

			// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const onOpener = Boolean((target as Element).closest?.('[aria-haspopup="menu"]'))

			if (swallowsOutsideClick({ onBackdrop, onOpener }, this.swallowOutsideClick)) {
				this.#unswallow?.()
				this.#unswallow = swallowClick()
			}
		}

		const onBlur = () => {
			this.close()
		}

		document.addEventListener('pointerdown', onDown, true)
		window.addEventListener('blur', onBlur)

		return () => {
			document.removeEventListener('pointerdown', onDown, true)
			window.removeEventListener('blur', onBlur)
			this.path = []
			this.views.clear()
			this.keyboard = false
		}
	}
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function createMenu(get: () => boolean, set: (open: boolean) => void) {
	return setContext(key, new MenuState(get, set))
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function getMenu() {
	return getContext<MenuState>(key)
}

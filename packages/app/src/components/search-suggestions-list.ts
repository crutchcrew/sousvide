import { invariant } from '@crutchcrew/invariant'

/* The list under a search field: what it shows, and which option the arrow keys are on. */

/** Where a search form keeps its list; `search-suggestions.astro` renders it. */
export const SLOT = '[data-slot="search-suggestions"]'

const LIST_ID = 'search-suggestions'

/** Only the focused field suggests anything, so there is one list at a time. */
let open: { input: HTMLInputElement; list: HTMLElement } | null = null

export function openList(): typeof open {
	return open
}

function slotOf(input: HTMLInputElement): HTMLElement {
	const slot = input.form?.querySelector<HTMLElement>(SLOT)

	invariant(slot, 'Search suggestions: slot element is missing')

	return slot
}

/** The line a screen reader reads out. */
function announce(input: HTMLInputElement, text: string) {
	const line = slotOf(input).querySelector('[aria-live]')

	invariant(line, 'Search suggestions: live region is missing')

	line.textContent = text
}

/** Tells a screen reader how many options there are. */
function announceCount(input: HTMLInputElement, count: number) {
	announce(input, `${count} ${count === 1 ? 'suggestion' : 'suggestions'}`)
}

/** The option an event happened on; null for the padding around the options. */
function optionAt({ target }: Event): Element | null {
	return target instanceof Element ? target.closest('[role="option"]') : null
}

/** Takes the list off the page. */
export function closeList(): void {
	if (!open) {
		return
	}

	const { input, list } = open

	open = null
	list.remove()
	input.setAttribute('aria-expanded', 'false')
	input.removeAttribute('aria-controls')
	input.removeAttribute('aria-activedescendant')
	announce(input, '')
}

/**
 * Lists `suggestions` under the field in place of what it listed before; none closes the list.
 * `press` runs when a mouse or finger goes down on an option, `choose` once it has clicked one, and
 * `cancel` when the browser takes the press over, as it does when a touch turns into a scroll.
 */
export function showList(
	input: HTMLInputElement,
	suggestions: string[],
	{
		press,
		cancel,
		choose,
	}: { press: () => void; cancel: () => void; choose: (option: Element) => void },
): void {
	closeList()

	if (suggestions.length === 0) {
		return
	}

	const slot = slotOf(input)

	/* The list is on the page only while it shows: the player's keys stay off while there is a listbox. */
	const list = slot
		.querySelector('template')
		?.content.querySelector<HTMLElement>('[role="listbox"]')
		?.cloneNode(true)

	invariant(list instanceof HTMLElement, 'Search suggestions: list template is missing')

	const row = list.querySelector('[role="option"]')

	invariant(row, 'Search suggestions: option template is missing')

	list.id = LIST_ID
	list.replaceChildren(
		...suggestions.map((text, index) => {
			const option = document.importNode(row, true)
			option.id = `${LIST_ID}-${index}`
			option.textContent = text

			return option
		}),
	)

	list.addEventListener('pointerdown', (event) => {
		if (optionAt(event)) {
			press()
		}
	})
	list.addEventListener('pointercancel', cancel)
	// A press on the list keeps the focus, and the phone's keyboard, in the field.
	list.addEventListener('mousedown', (event) => {
		event.preventDefault()
	})
	list.addEventListener('click', (event) => {
		const option = optionAt(event)

		if (option) {
			choose(option)
		}
	})

	slot.append(list)
	open = { input, list }
	input.setAttribute('aria-expanded', 'true')
	input.setAttribute('aria-controls', LIST_ID)
	announceCount(input, suggestions.length)
}

/** The option the arrow keys are on. */
export function selectedOption(): Element | null {
	return open?.list.querySelector('[aria-selected="true"]') ?? null
}

function select(input: HTMLInputElement, option: Element | null) {
	selectedOption()?.setAttribute('aria-selected', 'false')

	if (!option) {
		input.removeAttribute('aria-activedescendant')

		return
	}

	option.setAttribute('aria-selected', 'true')
	option.scrollIntoView({ block: 'nearest' })
	input.setAttribute('aria-activedescendant', option.id)
}

/** Moves through the options, with the field itself as the stop between the last and the first. */
export function moveSelection(delta: 1 | -1): void {
	if (!open) {
		return
	}

	const { input, list } = open
	const options = [...list.children]
	const selected = selectedOption()
	const index = selected ? options.indexOf(selected) : -1
	const stops = options.length + 1

	select(input, options[((index + 1 + delta + stops) % stops) - 1] ?? null)
}

/** What is listed for the text before stays only as far as it still fits, until the new answer comes. */
export function narrowList(text: string): void {
	if (!open) {
		return
	}

	const { input, list } = open

	select(input, null)

	for (const option of list.querySelectorAll('[role="option"]')) {
		if (!option.textContent.toLowerCase().startsWith(text.toLowerCase())) {
			option.remove()
		}
	}

	if (list.childElementCount === 0) {
		closeList()
	} else {
		announceCount(input, list.childElementCount)
	}
}

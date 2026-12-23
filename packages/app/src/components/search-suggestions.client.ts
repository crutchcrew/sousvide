import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import { parseChannelQuery, parseVideoQuery } from '#/lib/video-query'

import {
	closeList,
	moveSelection,
	narrowList,
	openList,
	selectedOption,
	showList,
	SLOT,
} from './search-suggestions-list'

/** How long the visitor has to stop typing before the server is asked. */
const DEBOUNCE_MS = 200

/** The endpoint refuses longer queries. */
const MAX_QUERY_LENGTH = 200

const MAX_SUGGESTIONS = 8

const answer = v.object({ suggestions: v.array(v.string()) })

/* Only the focused field suggests anything, so one pending request serves every form. */
let timer: ReturnType<typeof setTimeout> | undefined

let request: AbortController | null = null

/** Until when a 429 asked to wait. */
let pausedUntil = 0

/** What this tab's viewer chose, until a page from the server says the same. */
let choice: { enabled: boolean; viewer: string | undefined } | null = null

/** Whether the search fields may suggest anything now. */
export function suggestionsEnabled(): boolean {
	return Object.hasOwn(document.documentElement.dataset, 'searchSuggestions')
}

/** Closes the list and drops what is still on its way. */
export function dismissSuggestions(): void {
	clearTimeout(timer)
	request?.abort()
	request = null
	closeList()
}

function choose(input: HTMLInputElement, option: Element) {
	input.value = option.textContent
	dismissSuggestions()
	input.form?.requestSubmit()
}

/** Null for text that searches nothing: an empty field, and a link or an id, which opens its page. */
function searchText(input: HTMLInputElement): string | null {
	const text = input.value.trim()

	if (
		text === '' ||
		text.length > MAX_QUERY_LENGTH ||
		/^https?:/iu.test(text) ||
		parseVideoQuery(text) ||
		parseChannelQuery(text) !== null
	) {
		return null
	}

	return text
}

async function ask(input: HTMLInputElement, text: string) {
	const controller = new AbortController()
	const { signal } = controller

	request = controller

	let suggestions: string[] = []

	try {
		const response = await fetch(`/api/search/suggestions?${new URLSearchParams({ q: text })}`, {
			signal,
		})

		if (response.status === 429) {
			pausedUntil = Date.now() + Number(response.headers.get('Retry-After')) * 1000
		}

		if (response.ok) {
			;({ suggestions } = v.parse(answer, await response.json()))
		}
	} catch {
		// Without an answer there is nothing to suggest, and the search itself still works.
	}

	if (!signal.aborted) {
		showList(input, suggestions.slice(0, MAX_SUGGESTIONS), (option) => {
			choose(input, option)
		})
	}
}

function suggestFor(input: HTMLInputElement) {
	clearTimeout(timer)
	request?.abort()

	const text = searchText(input)

	if (text === null || !suggestionsEnabled()) {
		dismissSuggestions()

		return
	}

	narrowList(text)
	timer = setTimeout(
		() => {
			// Leaving the field in the middle of a composition ends it, which looks like typing.
			if (document.activeElement === input) {
				// Never rejects: a request that fails suggests nothing.
				// oxlint-disable-next-line eslint/no-void -- see above
				void ask(input, text)
			}
		},
		Math.max(DEBOUNCE_MS, pausedUntil - Date.now()),
	)
}

function onKeydown(event: KeyboardEvent) {
	const input = openList()?.input

	if (!input || event.isComposing) {
		return
	}

	const selected = selectedOption()

	if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
		event.preventDefault()
		moveSelection(event.key === 'ArrowDown' ? 1 : -1)
	} else if (event.key === 'Enter' && selected) {
		event.preventDefault()
		choose(input, selected)
	} else if (event.key === 'Escape') {
		// The first Escape closes only the list: the text stays, and so does the header's open search.
		event.preventDefault()
		event.stopPropagation()
		dismissSuggestions()
	}
}

/** The field is a combobox only while it can suggest something. */
function setRole(input: HTMLInputElement, enabled: boolean) {
	if (enabled) {
		input.setAttribute('role', 'combobox')
		input.setAttribute('aria-autocomplete', 'list')
		input.setAttribute('aria-expanded', 'false')
		// The browser's own list of past entries would cover this one.
		input.autocomplete = 'off'

		return
	}

	for (const name of ['role', 'aria-autocomplete', 'aria-expanded', 'autocomplete']) {
		input.removeAttribute(name)
	}
}

function bind(form: HTMLFormElement, input: HTMLInputElement) {
	input.addEventListener('input', (event) => {
		// An unfinished composition (IME) is not a query yet; `compositionend` follows it.
		if (!(event instanceof InputEvent && event.isComposing)) {
			suggestFor(input)
		}
	})
	input.addEventListener('compositionstart', dismissSuggestions)
	input.addEventListener('compositionend', () => {
		suggestFor(input)
	})
	input.addEventListener('keydown', onKeydown)
	input.addEventListener('blur', dismissSuggestions)
	form.addEventListener('submit', dismissSuggestions)
	form.addEventListener('click', (event) => {
		if (
			event.target instanceof Element &&
			event.target.closest('[data-slot="search:clear-button"]')
		) {
			dismissSuggestions()
		}
	})
}

/** Brings every search field on the page in line with the setting. Safe to call again. */
export function syncSuggestions(): void {
	dismissSuggestions()

	const enabled = suggestionsEnabled()

	for (const slot of document.querySelectorAll<HTMLElement>(SLOT)) {
		const form = slot.closest('form')
		const input = form?.querySelector<HTMLInputElement>('input[type="search"]')

		invariant(form && input, 'Search suggestions: search field is missing')
		setRole(input, enabled)

		if (!Object.hasOwn(slot.dataset, 'bound')) {
			slot.dataset.bound = ''
			bind(form, input)
		}
	}
}

/** Turns suggestions on or off on this page, and on the ones opened from it. */
export function chooseSuggestions(enabled: boolean): void {
	const root = document.documentElement

	choice = { enabled, viewer: root.dataset.viewer }
	root.toggleAttribute('data-search-suggestions', enabled)
	syncSuggestions()
}

/** A page rendered before the choice was saved still carries the old one, whenever it arrives. */
export function keepChoice(): void {
	const root = document.documentElement

	if (choice?.viewer !== root.dataset.viewer || choice?.enabled === suggestionsEnabled()) {
		choice = null
	}

	if (choice) {
		root.toggleAttribute('data-search-suggestions', choice.enabled)
	}
}

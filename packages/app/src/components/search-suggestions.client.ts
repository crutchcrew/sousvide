import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import { parseRetryAfter } from '#/lib/retry-after'
import { isYoutubeAddress, parseVideoQuery } from '#/lib/video-query'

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

/** Whether a press on an option dropped an answer that was still on its way. */
let droppedByPress = false

/** Until when a 429 asked to wait. */
let pausedUntil = 0

/** The viewer who turned suggestions off while this tab was open. */
let optedOut: string | undefined

/** Whether the search fields may suggest anything now. */
export function suggestionsEnabled(): boolean {
	return Object.hasOwn(document.documentElement.dataset, 'searchSuggestions')
}

/** Drops the answer that is still on its way. */
function cancelRequest() {
	clearTimeout(timer)
	timer = undefined
	request?.abort()
	request = null
	droppedByPress = false
}

/** A late answer would replace the list, and the option under the pointer with it. */
function pressOption() {
	const dropped = droppedByPress || timer !== undefined || request !== null

	cancelRequest()
	droppedByPress = dropped
}

/** Closes the list and drops what is still on its way. */
export function dismissSuggestions(): void {
	cancelRequest()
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
		isYoutubeAddress(text) ||
		parseVideoQuery(text)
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
			const now = Date.now()

			pausedUntil = now + (parseRetryAfter(response.headers.get('Retry-After'), now) ?? 0) * 1000
		}

		if (response.ok) {
			;({ suggestions } = v.parse(answer, await response.json()))
		}
	} catch {
		// Without an answer there is nothing to suggest, and the search itself still works.
	}

	if (!signal.aborted) {
		request = null
		showList(input, suggestions.slice(0, MAX_SUGGESTIONS), {
			press: pressOption,
			cancel: () => {
				// The press picked nothing, so what it dropped is asked for again.
				if (droppedByPress) {
					suggestFor(input)
				}
			},
			choose: (option) => {
				choose(input, option)
			},
		})
	}
}

function suggestFor(input: HTMLInputElement) {
	cancelRequest()

	const text = searchText(input)

	if (text === null || !suggestionsEnabled()) {
		dismissSuggestions()

		return
	}

	narrowList(text)
	timer = setTimeout(
		() => {
			timer = undefined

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
		// A late answer would replace the list, and with it the option picked here.
		cancelRequest()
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

const message = v.object({ enabled: v.boolean(), viewer: v.string() })

/** The other open tabs of this browser. The server loads this module too, to render the setting. */
const tabs = import.meta.env.SSR ? null : new BroadcastChannel('sousvide:search-suggestions')

tabs?.addEventListener('message', (event) => {
	const sent = v.safeParse(message, event.data)

	if (sent.success && sent.output.viewer === document.documentElement.dataset.viewer) {
		applyChoice(sent.output.enabled)
	}
})

/** Turns suggestions on or off here and in the viewer's other open tabs. */
export function chooseSuggestions(enabled: boolean): void {
	applyChoice(enabled)
	// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel only reaches its own origin
	tabs?.postMessage({ enabled, viewer: document.documentElement.dataset.viewer })
}

/** Off also holds on the pages opened from this one. */
function applyChoice(enabled: boolean) {
	const root = document.documentElement

	optedOut = enabled ? undefined : root.dataset.viewer
	root.toggleAttribute('data-search-suggestions', enabled)
	syncSuggestions()
}

/**
 * A page rendered before the opt-out was saved still has suggestions on, whenever it arrives. Only
 * off is kept: a page that has them off may know of a newer choice, made on another device.
 */
export function keepOptOut(): void {
	const root = document.documentElement

	if (optedOut === root.dataset.viewer) {
		delete root.dataset.searchSuggestions
	} else {
		optedOut = undefined
	}
}

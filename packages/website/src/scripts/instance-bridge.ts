/*
 * Bridges the instance policy fragment (`04 · Your instance`) and the annotated `compose.yaml`
 * below it: changing Access or Registration updates the invite CLI line, the Compose excerpt, its
 * access comment and persistent changed-line markers. Inline YAML toggles stay enabled on desktop
 * pointers and remain plain selectable text on touch/phone screens.
 */

import { initCopyButtons } from '../components/docs-copy'

const ACCESS_VALUES = ['private', 'public'] as const

const REGISTRATION_VALUES = ['invite', 'open', 'closed'] as const

type AccessValue = (typeof ACCESS_VALUES)[number]

type RegistrationValue = (typeof REGISTRATION_VALUES)[number]

interface PolicyState {
	access: AccessValue
	registration: RegistrationValue
}

const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

function isAccess(value: string | undefined): value is AccessValue {
	return value === 'private' || value === 'public'
}

function isRegistration(value: string | undefined): value is RegistrationValue {
	return value === 'invite' || value === 'open' || value === 'closed'
}

function pulseLine(el: HTMLElement | null): void {
	const line = el?.closest<HTMLElement>('.ln')

	if (!line) {
		return
	}

	const existing = flashTimers.get(line)

	if (existing !== undefined) {
		clearTimeout(existing)
	}

	delete line.dataset.flash

	requestAnimationFrame(() => {
		line.dataset.flash = 'true'
	})

	const timer = setTimeout(() => {
		delete line.dataset.flash
		flashTimers.delete(line)
	}, 900)

	flashTimers.set(line, timer)
}

function setChanged(el: HTMLElement | null, changed: boolean): void {
	const line = el?.closest<HTMLElement>('.ln')

	if (!line) {
		return
	}

	line.toggleAttribute('data-changed', changed)
}

function updateRadios(
	container: HTMLElement,
	key: 'access' | 'registration',
	activeValue: string,
): void {
	for (const radio of container.querySelectorAll<HTMLButtonElement>(`[data-policy-key="${key}"]`)) {
		const checked = radio.dataset.policyValue === activeValue

		radio.setAttribute('aria-checked', String(checked))
		radio.tabIndex = checked ? 0 : -1
	}
}

function updateInviteRow(container: HTMLElement, registration: RegistrationValue): void {
	const codeEl = container.querySelector<HTMLElement>('[data-invite-code]')

	if (!codeEl) {
		return
	}

	// Open needs no invite and closed refuses invites: show a placeholder dash that screen readers skip.
	if (registration === 'invite') {
		codeEl.removeAttribute('aria-hidden')
	} else {
		codeEl.setAttribute('aria-hidden', 'true')
	}

	// The markup's code is the one source; keep it before a dash replaces it.
	codeEl.dataset.code ??= codeEl.textContent
	codeEl.textContent = registration === 'invite' ? codeEl.dataset.code : '—'
}

function updateCompose(
	compose: HTMLElement | null,
	state: PolicyState,
	changed?: 'access' | 'registration',
): void {
	if (!compose) {
		return
	}

	const accessEl = compose.querySelector<HTMLButtonElement>('[data-compose-toggle="access"]')
	const regEl = compose.querySelector<HTMLButtonElement>('[data-compose-toggle="registration"]')
	const accessNote = compose.querySelector<HTMLElement>('[data-compose-note="access"]')

	if (accessEl) {
		accessEl.textContent = state.access
		accessEl.setAttribute('aria-label', `SOUSVIDE_ACCESS: ${state.access}`)
		setChanged(accessEl, state.access !== 'private')
	}

	if (regEl) {
		regEl.textContent = state.registration
		regEl.setAttribute('aria-label', `SOUSVIDE_REGISTRATION: ${state.registration}`)
		setChanged(regEl, state.registration !== 'invite')
	}

	if (accessNote) {
		const noteText =
			state.access === 'public' ? accessNote.dataset.notePublic : accessNote.dataset.notePrivate

		if (noteText !== undefined) {
			accessNote.textContent = noteText
		}
	}

	if (changed === 'access') {
		pulseLine(accessEl)
	} else if (changed === 'registration') {
		pulseLine(regEl)
	}

	const copyBtn = compose.querySelector<HTMLButtonElement>('[data-compose-copy]')
	const template = compose.dataset.composeTemplate

	if (copyBtn && template !== undefined) {
		copyBtn.dataset.copyText = template
			.replace('__ACCESS__', state.access)
			.replace('__REGISTRATION__', state.registration)
	}
}

function handleRadioKeys(event: KeyboardEvent): void {
	const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
	const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp'

	if (!forward && !backward) {
		return
	}

	const radio =
		event.target instanceof HTMLElement
			? event.target.closest<HTMLButtonElement>('[role="radio"]')
			: null

	const group = radio?.closest<HTMLElement>('[role="radiogroup"]')

	if (!radio || !group) {
		return
	}

	const items = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
	const index = items.indexOf(radio)

	if (index === -1 || items.length === 0) {
		return
	}

	event.preventDefault()

	const delta = forward ? 1 : -1
	const next = items[(index + delta + items.length) % items.length]

	next.focus()
	next.click()
}

export function initInstanceBridge(): void {
	const demo = document.querySelector<HTMLElement>('[data-instance-demo]')
	const compose = document.querySelector<HTMLElement>('[data-compose-live]')

	if (!demo && !compose) {
		return
	}

	initCopyButtons()

	const copyBtn = compose?.querySelector<HTMLButtonElement>('[data-compose-copy]')

	if (copyBtn) {
		copyBtn.disabled = false
	}

	if (demo) {
		demo.removeAttribute('aria-hidden')
		demo.inert = false
	}

	const state: PolicyState = {
		access: 'private',
		registration: 'invite',
	}

	const touchMedia = matchMedia('(max-width: 599px), (pointer: coarse)')

	function syncInlineToggles(): void {
		if (!compose) {
			return
		}

		const disableInline = touchMedia.matches
		const toggles = [...compose.querySelectorAll<HTMLButtonElement>('[data-compose-toggle]')]

		// Disabling the focused value would drop focus to the page: hand it to the code block.
		if (disableInline && toggles.some((toggle) => toggle === document.activeElement)) {
			compose.querySelector<HTMLElement>('pre')?.focus({ preventScroll: true })
		}

		for (const toggle of toggles) {
			toggle.disabled = disableInline
		}
	}

	function sync(changed?: 'access' | 'registration'): void {
		if (demo) {
			updateRadios(demo, 'access', state.access)
			updateRadios(demo, 'registration', state.registration)
			updateInviteRow(demo, state.registration)
		}

		updateCompose(compose, state, changed)
	}

	demo?.addEventListener('click', (event) => {
		const radio =
			event.target instanceof Element
				? event.target.closest<HTMLButtonElement>('[data-policy-key]')
				: null

		if (!radio) {
			return
		}

		const { policyKey, policyValue } = radio.dataset

		if (policyKey === 'access' && isAccess(policyValue) && policyValue !== state.access) {
			state.access = policyValue
			sync('access')
		} else if (
			policyKey === 'registration' &&
			isRegistration(policyValue) &&
			policyValue !== state.registration
		) {
			state.registration = policyValue
			sync('registration')
		}
	})

	demo?.addEventListener('keydown', handleRadioKeys)

	compose?.addEventListener('click', (event) => {
		const toggle =
			event.target instanceof Element
				? event.target.closest<HTMLButtonElement>('[data-compose-toggle]')
				: null

		if (!toggle || toggle.disabled) {
			return
		}

		const kind = toggle.dataset.composeToggle

		if (kind === 'access') {
			const nextIndex = (ACCESS_VALUES.indexOf(state.access) + 1) % ACCESS_VALUES.length

			state.access = ACCESS_VALUES[nextIndex] ?? 'private'
			sync('access')
		} else if (kind === 'registration') {
			const nextIndex =
				(REGISTRATION_VALUES.indexOf(state.registration) + 1) % REGISTRATION_VALUES.length

			state.registration = REGISTRATION_VALUES[nextIndex] ?? 'invite'
			sync('registration')
		}
	})

	touchMedia.addEventListener('change', syncInlineToggles)
	syncInlineToggles()
	sync()
}

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import '../../tests/harness/player-dom'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import { keyboard } from './keyboard'
import { PlayerState } from './player.state'
import { PLAYER_SHORTCUTS, type Shortcut } from './shortcuts'

/** A press of each key on a US keyboard, by the name `Shortcut.keys` gives it. */
const PRESSES = new Map<string, KeyboardEventInit>([
	[' ', { key: ' ', code: 'Space' }],
	[',', { key: ',', code: 'Comma' }],
	['.', { key: '.', code: 'Period' }],
	['/', { key: '/', code: 'Slash' }],
	['<', { key: '<', code: 'Comma', shiftKey: true }],
	['>', { key: '>', code: 'Period', shiftKey: true }],
	['?', { key: '?', code: 'Slash', shiftKey: true }],
	['Chapter+ArrowLeft', { key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true }],
	['Chapter+ArrowRight', { key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true }],
])

for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape']) {
	PRESSES.set(key, { key, code: key })
}

for (const key of ['k', 'j', 'l', 'm', 'f', 'c']) {
	PRESSES.set(key, { key, code: `Key${key.toUpperCase()}` })
}

for (let digit = 0; digit < 10; digit += 1) {
	PRESSES.set(`${digit}`, { key: `${digit}`, code: `Digit${digit}` })
}

const KEYS = [...PRESSES.keys()]

const REPEATING = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'j', 'l', ',', '.', '<', '>']

function setPlatform(platform: string) {
	Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
}

function add(html: string): HTMLElement {
	document.body.insertAdjacentHTML('beforeend', html)

	const element = document.body.lastElementChild

	if (!(element instanceof HTMLElement)) {
		throw new TypeError('nothing added')
	}

	return element
}

describe('keyboard', () => {
	let ran: string[] = []

	let detach: (() => void) | undefined

	/* The real key list and the page's two keys, recording the key instead of acting on a video. */
	function attach(characterKeys = true) {
		const page: Shortcut = {
			group: 'Page',
			label: 'Page',
			keys: ['/', '?'],
			run: () => {
				// Replaced below.
			},
		}

		const shortcuts = [...PLAYER_SHORTCUTS, page].map(
			({ group, label, keys, repeat = false }): Shortcut => ({
				group,
				label,
				keys,
				repeat,
				anytime: true,
				run: (_player, _event, key) => {
					ran.push(key)
				},
			}),
		)

		const player = new PlayerState({
			backend: fakeBackend(),
			seekStep: 10,
			quality: 'auto',
			cellularQuality: 'auto',
			minimumQuality: '144p',
		})

		detach =
			keyboard(player, { shortcuts, characterKeys })(add('<div><button>Play</button></div>')) ??
			undefined
	}

	/* Presses a key and returns what ran, and whether the browser was kept from acting on it. */
	function press(init: KeyboardEventInit | undefined, target: EventTarget = document.body) {
		const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })

		ran = []
		target.dispatchEvent(event)

		return { ran, prevented: event.defaultPrevented }
	}

	function runs(init: KeyboardEventInit | undefined, target?: EventTarget) {
		return press(init, target).ran
	}

	/* The keys that do something on `target`. */
	function working(target?: EventTarget, extra: KeyboardEventInit = {}) {
		return KEYS.filter((key) => runs({ ...PRESSES.get(key), ...extra }, target).length > 0)
	}

	beforeEach(() => {
		setPlatform('Linux x86_64')
		attach()
	})

	afterEach(() => {
		detach?.()
		document.body.innerHTML = ''
	})

	it('has a press here for every key of the list', () => {
		expect(PLAYER_SHORTCUTS.flatMap(({ keys }) => keys).toSorted()).toEqual(
			KEYS.filter((key) => key !== '/' && key !== '?').toSorted(),
		)
	})

	it.each(KEYS)('runs %p and keeps it from the page', (key) => {
		expect(press(PRESSES.get(key))).toEqual({ ran: [key], prevented: true })
	})

	it('leaves Ctrl, Meta and Alt combinations to the browser, except the chapter keys', () => {
		const plain = KEYS.filter((key) => !key.startsWith('Chapter+'))

		for (const modifier of ['ctrlKey', 'metaKey', 'altKey'] as const) {
			for (const key of plain) {
				const chapter = modifier === 'ctrlKey' && (key === 'ArrowLeft' || key === 'ArrowRight')

				expect(press({ ...PRESSES.get(key), [modifier]: true })).toEqual(
					chapter ? { ran: [`Chapter+${key}`], prevented: true } : { ran: [], prevented: false },
				)
			}
		}
	})

	it('ignores Shift with keys that do not need it', () => {
		// Punctuation and digits go by what the press types: a digit with Shift is AZERTY's.
		expect(
			working(undefined, { shiftKey: true }).filter((key) => !/^[\d,./<>?]$/u.test(key)),
		).toEqual([])
		expect(runs({ key: '&', code: 'Digit7', shiftKey: true })).toEqual([])
		expect(runs({ key: 'K', code: 'KeyK', shiftKey: true })).toEqual([])
	})

	it('takes the chapter keys with Option alone on macOS and Ctrl alone elsewhere', () => {
		const arrow = { key: 'ArrowLeft', code: 'ArrowLeft' }

		expect(runs({ ...arrow, ctrlKey: true })).toEqual(['Chapter+ArrowLeft'])
		expect(runs({ ...arrow, altKey: true })).toEqual([])

		detach?.()
		setPlatform('MacIntel')
		attach()

		expect(runs({ ...arrow, altKey: true })).toEqual(['Chapter+ArrowLeft'])
		expect(runs({ ...arrow, ctrlKey: true })).toEqual([])
		// VoiceOver's own modifier.
		expect(runs({ ...arrow, ctrlKey: true, altKey: true })).toEqual([])
		expect(runs({ ...arrow, altKey: true, shiftKey: true })).toEqual([])
	})

	it.each([
		'<input>',
		'<input type="search">',
		'<textarea></textarea>',
		'<select></select>',
		'<div contenteditable="true"></div>',
	])('leaves every key to %s', (html) => {
		expect(working(add(html))).toEqual([])
	})

	it.each(['<dialog open></dialog>', '<div role="menu"></div>', '<div role="listbox"></div>'])(
		'does nothing while %s is open, wherever the focus is',
		(html) => {
			const layer = add(html)

			expect(working()).toEqual([])
			layer.remove()
			expect(working()).toEqual(KEYS)
		},
	)

	it('does nothing while the page keeps the player inert', () => {
		document.body.setAttribute('inert', '')
		expect(working()).toEqual([])
		document.body.removeAttribute('inert')
		expect(working()).toEqual(KEYS)
	})

	it('works while a menu is mounted but closed', () => {
		add('<div role="menu" popover="manual"></div>')

		expect(working()).toEqual(KEYS)
	})

	it('leaves only space to a focused page button', () => {
		expect(working(add('<button>Like</button>'))).toEqual(KEYS.filter((key) => key !== ' '))
	})

	it('leaves the keys that scroll to a focused log', () => {
		const scrolling = ['ArrowUp', 'ArrowDown', 'Home', 'End']
		const log = add('<div role="log" tabindex="0"></div>')

		expect(working(log)).toEqual(KEYS.filter((key) => !scrolling.includes(key)))

		for (const key of scrolling) {
			expect(press(PRESSES.get(key), log).prevented).toBe(false)
		}
	})

	it('works on the seek bar', () => {
		expect(working(add('<input type="range" data-player-seek>'))).toEqual(KEYS)
	})

	it('repeats only the keys that move by steps, and still keeps held ones from the page', () => {
		expect(working(undefined, { repeat: true }).toSorted()).toEqual(REPEATING.toSorted())
		expect(press({ ...PRESSES.get('k'), repeat: true })).toEqual({ ran: [], prevented: true })
	})

	it.each([
		['AZERTY 7', { key: 'è', code: 'Digit7' }, '7'],
		['AZERTY 7 with Shift', { key: '7', code: 'Digit7', shiftKey: true }, '7'],
		['the numpad', { key: '7', code: 'Numpad7' }, '7'],
		['the numpad without Num Lock', { key: 'Home', code: 'Numpad7' }, 'Home'],
		['QWERTZ /', { key: '/', code: 'Digit7', shiftKey: true }, '/'],
		['AZERTY <', { key: '<', code: 'IntlBackslash' }, '<'],
		['AZERTY ,', { key: ',', code: 'KeyM' }, ','],
		['AZERTY M', { key: 'm', code: 'Semicolon' }, 'm'],
		['Caps Lock', { key: 'K', code: 'KeyK' }, 'k'],
		['Cyrillic K', { key: 'л', code: 'KeyK' }, 'k'],
		['Greek K', { key: 'κ', code: 'KeyK' }, 'k'],
	])('reads %s', (_name, init, key) => {
		expect(runs(init)).toEqual([key])
	})

	it('goes by the letter, not its place, on another Latin layout', () => {
		// Dvorak types T where QWERTY has K.
		expect(runs({ key: 't', code: 'KeyK' })).toEqual([])
	})

	it('leaves only the character keys out when they are off', () => {
		detach?.()
		attach(false)

		expect(working()).toEqual(KEYS.filter((key) => key === ' ' || key.length > 1))
	})
})

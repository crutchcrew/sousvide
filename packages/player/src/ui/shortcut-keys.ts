const PUNCTUATION = new Set(['<', '>', '?', '/', ',', '.'])

/** Whether `key` is a character key, which WCAG 2.1.4 wants an off switch for. */
export function isCharacterKey(key: string): boolean {
	return key.length === 1 && key !== ' '
}

/** Whether the chapter keys take Option, as on Apple's platforms, rather than Ctrl. */
export function usesOptionKey(): boolean {
	return /mac|iphone|ipad/iu.test(navigator.platform)
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

/** The digit a press means, by place so that AZERTY's shifted top row works, or null. */
function digitOf({ key, code, shiftKey }: KeyPress): string | null {
	const digit = /^(?:Digit|Numpad)(?<digit>\d)$/u.exec(code)?.groups?.digit

	if (digit === undefined) {
		return null
	}

	/* Without Num Lock the numpad's keys are Home, End and the arrows. */
	return key === digit || (code.startsWith('Digit') && !shiftKey) ? digit : null
}

/** A press with a modifier: one of the chapter keys, or null. */
function chapterKey(
	{ key, altKey, ctrlKey, metaKey, shiftKey }: KeyPress,
	option: boolean,
): string | null {
	/* Never with a second modifier: VoiceOver's own keys are Ctrl+Option. */
	const alone = (option ? altKey && !ctrlKey : ctrlKey && !altKey) && !metaKey && !shiftKey

	return alone && (key === 'ArrowLeft' || key === 'ArrowRight') ? `Chapter+${key}` : null
}

/**
 * The name a press has in `Shortcut.keys`, or null for one that stays with the browser: `event.key`
 * in lower case, `Chapter+ArrowLeft` and `Chapter+ArrowRight` with Option (`option`) or Ctrl, a
 * digit by its place on the keyboard, and a letter by its place where the layout isn't Latin.
 */
export function shortcutKey(event: KeyPress, option: boolean): string | null {
	const { key, code, altKey, ctrlKey, metaKey, shiftKey } = event

	if (altKey || ctrlKey || metaKey) {
		return chapterKey(event, option)
	}

	/* First, and with or without Shift: layouts type these from different keys, digits among them. */
	if (PUNCTUATION.has(key)) {
		return key
	}

	const digit = digitOf(event)

	if (digit !== null || shiftKey) {
		return digit
	}

	if (/^[a-z]$/iu.test(key)) {
		return key.toLowerCase()
	}

	const letter = /^Key(?<letter>[A-Z])$/u.exec(code)?.groups?.letter

	return letter !== undefined && /^[\p{L}\p{M}]+$/u.test(key) && !/\p{Script=Latin}/u.test(key)
		? letter.toLowerCase()
		: key
}

/** A key as a dialog shows it: the text on the key, and its name where that text is a symbol. */
export interface KeyCap {
	text: string
	name?: string
}

const KEY_CAPS = new Map<string, KeyCap>([
	[' ', { text: 'Space' }],
	['Escape', { text: 'Esc' }],
	['ArrowLeft', { text: '←', name: 'Left arrow' }],
	['ArrowRight', { text: '→', name: 'Right arrow' }],
	['ArrowUp', { text: '↑', name: 'Up arrow' }],
	['ArrowDown', { text: '↓', name: 'Down arrow' }],
	[',', { text: ',', name: 'Comma' }],
	['.', { text: '.', name: 'Period' }],
	['<', { text: '<', name: 'Less than' }],
	['>', { text: '>', name: 'Greater than' }],
	['/', { text: '/', name: 'Slash' }],
	['?', { text: '?', name: 'Question mark' }],
])

/** The keys to press together for `key`, a name from `Shortcut.keys`. */
export function keyCaps(key: string, option: boolean): KeyCap[] {
	const chapter = /^Chapter\+(?<arrow>.+)$/u.exec(key)?.groups?.arrow

	return chapter === undefined
		? [KEY_CAPS.get(key) ?? { text: key.length === 1 ? key.toUpperCase() : key }]
		: [{ text: option ? 'Option' : 'Ctrl' }, ...keyCaps(chapter, option)]
}

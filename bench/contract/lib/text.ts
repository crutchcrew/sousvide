/* Text a contract run compares: normalised timestamps and captured values, a stable sort. */
import { CryptoHasher } from 'bun'

/** The run's window: timestamps inside it were written by the run and differ by milliseconds. */
export interface Window {
	from: number
	to: number
	/** The scripts' `volatile` patterns: values each stack makes up on its own, e.g. random ids. */
	volatile?: RegExp[]
}

/**
 * Replaces what the run wrote at its own clock: ISO dates and millisecond timestamps (13 digits)
 * inside the run's window become `<now>`, and matches of the scripts' `volatile` patterns become
 * `<volatile>`. Nothing else changes; ids, signed URLs (signed per three-hour bucket) and the
 * seeded data compare as they are.
 */
export function normalise(text: string, window: Window): string {
	function inside(ms: number): boolean {
		return ms >= window.from && ms <= window.to
	}

	const stable = (window.volatile ?? []).reduce(
		(current, pattern) => current.replaceAll(pattern, '<volatile>'),
		text,
	)

	return stable
		.replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/gu, (iso) =>
			inside(Date.parse(iso)) ? '<now>' : iso,
		)
		.replaceAll(/(?<!\d)\d{13}(?!\d)/gu, (ms) => (inside(Number(ms)) ? '<now>' : ms))
}

/** Sorts by UTF-16 code units, as `toSorted()` does without a comparator. */
export function byCodeUnits(left: string, right: string): number {
	if (left < right) {
		return -1
	}

	return left > right ? 1 : 0
}

/** What a stack captured so far (`Step.capture`), by name. */
export type Captured = Map<string, string>

/** `{{name}}` replaced by the stack's captured value; a name not captured yet is a script error. */
export function substitute(text: string, captured: Captured): string {
	return text.replaceAll(/\{\{(?<name>[\w-]+)\}\}/gu, (_, name: string) => {
		const value = captured.get(name)

		if (value === undefined) {
			throw new Error(`{{${name}}} is sent before a step captured it`)
		}

		return value
	})
}

/** The stack's captured values, and their SHA-256 in hex, as `<name>` and `<sha256:name>`. */
export function maskCaptured(text: string, captured: Captured): string {
	let masked = text

	for (const [name, value] of captured) {
		masked = masked.replaceAll(
			new CryptoHasher('sha256').update(value).digest('hex'),
			`<sha256:${name}>`,
		)
	}

	// The longest first, so a value inside another (a user id in a playlist id) can't split it
	const values = [...captured].toSorted(([, left], [, right]) => right.length - left.length)

	for (const [name, value] of values) {
		masked = masked.replaceAll(value, `<${name}>`)
	}

	return masked
}

/** Everything a stack's text goes through before it is compared: the scripts' own rewrites first. */
export function normaliser(
	rewrites: ((text: string) => string)[],
	captured: Captured,
	window: Window,
): (text: string) => string {
	return (text) =>
		normalise(
			maskCaptured(
				rewrites.reduce((rewritten, rewrite) => rewrite(rewritten), text),
				captured,
			),
			window,
		)
}

/* Text a contract run compares: normalised timestamps, a stable sort. */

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

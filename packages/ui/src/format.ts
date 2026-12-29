const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

const compactWhole = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 0 })

const exact = new Intl.NumberFormat('en')

const date = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric',
	timeZone: 'UTC',
})

const dateTime = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
	timeZone: 'UTC',
})

export function formatWatchers(n: number): string {
	return `${formatCompact(n)} watching`
}

/** Compact number with one decimal, dropped from 100K up to a million (e.g. "12.3K", "123K", "4.5M"). */
export function formatCompact(n: number): string {
	return (n >= 100_000 && n < 1_000_000 ? compactWhole : compact).format(n)
}

/** Exact integer with locale grouping (e.g. "1,234,567"). */
export function formatExact(n: number): string {
	return exact.format(n)
}

/**
 * Short date string in the "en-US" locale, UTC timezone.
 * Pass `{ time: true }` to include hours and minutes (e.g. for scheduled streams).
 */
export function formatDate(
	timestamp: Date | number,
	{ time = false }: { time?: boolean } = {},
): string {
	const value = new Date(timestamp)

	/* A formatter throws on an invalid date. */
	return Number.isNaN(value.getTime()) ? value.toString() : (time ? dateTime : date).format(value)
}

/** Upcoming-stream headline, using the first two nonzero countdown units. */
export function formatCountdown(timestamp: Date | number, now = Date.now()): string {
	let remaining = Math.max(0, new Date(timestamp).getTime() - now)
	const parts: string[] = []

	for (const [unit, ms] of [
		['day', 86_400_000],
		['hour', 3_600_000],
		['minute', 60_000],
	] as const) {
		const count = Math.floor(remaining / ms)
		remaining %= ms

		if (count > 0) {
			parts.push(`${count} ${unit}${count === 1 ? '' : 's'}`)
		}
	}

	return parts.length > 0 ? `Starts in ${parts.slice(0, 2).join(', ')}` : 'Starts soon'
}

// "mo" for months so they never read as minutes.
const UNITS = [
	[31_536_000_000, 'y'],
	[2_592_000_000, 'mo'],
	[604_800_000, 'w'],
	[86_400_000, 'd'],
	[3_600_000, 'h'],
	[60_000, 'm'],
] as const satisfies readonly (readonly [number, string])[]

/**
 * Age as a meta line writes it: the largest unit that fits, abbreviated ("3h ago", "in 2d",
 * "5mo ago", "just now"). Matches the iOS client.
 */
export function formatShortAge(timestamp: number, now = Date.now()): string {
	const diff = timestamp - now

	for (const [ms, suffix] of UNITS) {
		if (Math.abs(diff) >= ms) {
			const amount = `${Math.round(Math.abs(diff) / ms)}${suffix}`

			return diff > 0 ? `in ${amount}` : `${amount} ago`
		}
	}

	return 'just now'
}

/**
 * Formats a duration in seconds as YouTube displays it, e.g. `9:05`, `1:02:03`.
 */
export function formatDuration(totalSeconds: number): string {
	const hours = Math.floor(totalSeconds / 3600)
	const minutes = Math.floor((totalSeconds % 3600) / 60)
	const seconds = Math.floor(totalSeconds % 60)
	const parts = hours > 0 ? [hours, minutes, seconds] : [minutes, seconds]

	return parts.map((part, i) => (i === 0 ? `${part}` : `${part}`.padStart(2, '0'))).join(':')
}

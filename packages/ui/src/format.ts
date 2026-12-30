/** One formatter per language, since building one is far slower than using it. */
function perLocale<Formatter>(
	create: (locale: string) => Formatter,
): (locale: string) => Formatter {
	const formatters = new Map<string, Formatter>()

	return (locale) => {
		const formatter = formatters.get(locale) ?? create(locale)
		formatters.set(locale, formatter)

		return formatter
	}
}

const compact = perLocale(
	(locale) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }),
)

const compactWhole = perLocale(
	(locale) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 0 }),
)

const exact = perLocale((locale) => new Intl.NumberFormat(locale))

const percent = perLocale((locale) => new Intl.NumberFormat(locale, { style: 'percent' }))

/*
 * English takes the narrow style ("3h ago"), as the iOS client does. Other languages take the short one:
 * their narrow style can be a bare "-3 h", which doesn't read as an age.
 */
const shortAge = perLocale(
	(locale) =>
		new Intl.RelativeTimeFormat(locale, { style: isEnglish(locale) ? 'narrow' : 'short' }),
)

const now = perLocale((locale) => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }))

const relative = perLocale((locale) => new Intl.RelativeTimeFormat(locale))

function isEnglish(locale: string): boolean {
	return `${locale}-`.startsWith('en-')
}

/** Compact number with one decimal, dropped from 100K up to a million (e.g. "12.3K", "123K", "4.5M"). */
export function formatCompact(n: number, locale: string): string {
	return (n >= 100_000 && n < 1_000_000 ? compactWhole : compact)(locale).format(n)
}

/** Exact number with the language's grouping (e.g. "1,234,567"). */
export function formatExact(n: number, locale: string): string {
	return exact(locale).format(n)
}

/** A share between 0 and 1 as a whole percentage (e.g. "45%"). */
export function formatPercent(share: number, locale: string): string {
	return percent(locale).format(share)
}

let lastDate: { key: string; formatter: Intl.DateTimeFormat } | undefined

/** Keeps the last formatter only: a list writes all its dates alike, and viewers bring any number of time zones. */
function dateFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
	const key = JSON.stringify([locale, options])

	if (lastDate?.key !== key) {
		lastDate = { key, formatter: new Intl.DateTimeFormat(locale, options) }
	}

	return lastDate.formatter
}

/**
 * A date such as "Mar 5, 2026". The time zone is always named, because the server's and the browser's own
 * differ; `options` replaces the parts shown.
 */
export function formatDate(
	timestamp: Date | number,
	locale: string,
	{ timeZone, ...options }: Intl.DateTimeFormatOptions & { timeZone: string },
): string {
	const parts =
		Object.keys(options).length > 0
			? options
			: ({ month: 'short', day: 'numeric', year: 'numeric' } as const)

	const value = new Date(timestamp)

	/* A formatter throws on an invalid date. */
	return Number.isNaN(value.getTime())
		? value.toString()
		: dateFormatter(locale, { ...parts, timeZone }).format(value)
}

const DURATION_UNITS = [
	['days', 86_400],
	['hours', 3600],
	['minutes', 60],
	['seconds', 1],
] as const

type DurationUnit = (typeof DURATION_UNITS)[number][0]

/** Splits whole seconds into their nonzero units, largest first. */
function durationParts(totalSeconds: number): [DurationUnit, number][] {
	let remaining = Math.max(0, Math.floor(totalSeconds))

	return DURATION_UNITS.flatMap(([unit, size]): [DurationUnit, number][] => {
		const count = Math.floor(remaining / size)
		remaining %= size

		return count > 0 ? [[unit, count]] : []
	})
}

/** The wait until `timestamp` in its first two nonzero units ("1 day, 2 hours"), or null within a minute of it. */
export function formatCountdown(
	timestamp: Date | number,
	locale: string,
	currentTime = Date.now(),
): string | null {
	const parts = durationParts((new Date(timestamp).getTime() - currentTime) / 1000)
		.filter(([unit]) => unit !== 'seconds')
		.slice(0, 2)

	return parts.length === 0
		? null
		: new Intl.DurationFormat(locale, { style: 'long' }).format(Object.fromEntries(parts))
}

const spoken = perLocale(
	(locale) => new Intl.DurationFormat(locale, { style: 'long', secondsDisplay: 'auto' }),
)

/** A duration as a screen reader should say it: "1 hour, 2 minutes, 3 seconds". */
export function formatSpokenDuration(totalSeconds: number, locale: string): string {
	// Browsers from before 2025 lack it, and a player has to work there: they get the clock
	if (!('DurationFormat' in Intl)) {
		return formatDuration(totalSeconds)
	}

	const parts = durationParts(totalSeconds)

	return parts.length === 0
		? formatUnit(0, 'second', locale)
		: spoken(locale).format(Object.fromEntries(parts))
}

/** A count of one unit in words: "1 second", "30 days". */
export function formatUnit(
	count: number,
	unit: 'second' | 'minute' | 'hour' | 'day',
	locale: string,
): string {
	return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(count)
}

/** Seconds in brief, for a control's label: "10 sec". */
export function formatSeconds(count: number, locale: string): string {
	return new Intl.NumberFormat(locale, { style: 'unit', unit: 'second' }).format(count)
}

/** Minutes in brief, for a control's label: "10 min". */
export function formatMinutes(count: number, locale: string): string {
	return new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute' }).format(count)
}

const AGE_UNITS = [
	[31_536_000_000, 'year'],
	[2_592_000_000, 'month'],
	[604_800_000, 'week'],
	[86_400_000, 'day'],
	[3_600_000, 'hour'],
	[60_000, 'minute'],
] as const satisfies readonly (readonly [number, Intl.RelativeTimeFormatUnit])[]

/** Age as a meta line writes it: the largest unit that fits, abbreviated ("3h ago", "in 2d", "just now"). */
export function formatShortAge(
	timestamp: number,
	locale: string,
	currentTime = Date.now(),
): string {
	const diff = timestamp - currentTime

	for (const [ms, unit] of AGE_UNITS) {
		if (Math.abs(diff) >= ms) {
			return shortAge(locale).format(Math.sign(diff) * Math.round(Math.abs(diff) / ms), unit)
		}
	}

	return isEnglish(locale) ? 'just now' : now(locale).format(0, 'second')
}

/** An age in one unit, in words: "3 days ago". */
export function formatAge(
	count: number,
	unit: Intl.RelativeTimeFormatUnit,
	locale: string,
): string {
	return relative(locale).format(-count, unit)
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

/* The formatters of `@sousvide/ui/format` in the language and time zone of the request being answered. */

import * as format from '@sousvide/ui/format'

import { isCalendarDay } from '#/lib/calendar-day'
import {
	compactCount as compactCountIn,
	exactCount as exactCountIn,
	type CountInputs,
	type PluralMessage,
} from '#/lib/plural'

import { getLocale } from './paraglide/runtime'
import { getTimeZone } from './time-zone'

export function formatCompact(n: number): string {
	return format.formatCompact(n, getLocale())
}

export function formatExact(n: number): string {
	return format.formatExact(n, getLocale())
}

export function formatShortAge(timestamp: number): string {
	return format.formatShortAge(timestamp, getLocale())
}

export function formatCountdown(timestamp: number): string | null {
	return format.formatCountdown(timestamp, getLocale())
}

export function formatUnit(count: number, unit: Parameters<typeof format.formatUnit>[1]): string {
	return format.formatUnit(count, unit, getLocale())
}

/** A date in the viewer's time zone. `options` replaces the parts shown, or the zone. */
export function formatDate(
	timestamp: Date | number,
	options: Intl.DateTimeFormatOptions = {},
): string {
	return format.formatDate(timestamp, getLocale(), { timeZone: getTimeZone(), ...options })
}

/**
 * The date YouTube published a video, which is an instant or a calendar day alone, or null when it can't be
 * read. A day has no time zone: moving it to the viewer's could show the day before.
 */
export function formatPublished(published: string): string | null {
	const timestamp = Date.parse(published)

	if (Number.isNaN(timestamp)) {
		return null
	}

	return formatDate(timestamp, isCalendarDay(published) ? { timeZone: 'UTC' } : {})
}

/** The inputs of a count message that shows the count in full: `m.videos_count(exactCount(12))`. */
export function exactCount(count: number): CountInputs {
	return exactCountIn(count, getLocale())
}

/** The inputs of a count message that shows "1.2K": `m.views_count(compactCount(1234))`. */
export function compactCount(count: number): CountInputs {
	return compactCountIn(count, getLocale())
}

/* Counts that between them reach every plural form of every language; 1.5 is for languages whose `other` is for fractions. */
const SAMPLES = [...Array.from({ length: 101 }, (_, count) => count), 1_000_000, 1.5]

const samples = new Map<string, Map<Intl.LDMLPluralRule, number>>()

function samplesOf(locale: string): Map<Intl.LDMLPluralRule, number> {
	const known = samples.get(locale)

	if (known !== undefined) {
		return known
	}

	const rule = new Intl.PluralRules(locale)
	// Reversed, so that the first count of each form is the one kept
	const found = new Map(SAMPLES.toReversed().map((count) => [rule.select(count), count]))
	samples.set(locale, found)

	return found
}

/** A count message for an island or a script, which picks the form itself: `pluralMessage(m.videos_count)`. */
export function pluralMessage(message: (inputs: CountInputs) => string): PluralMessage {
	const locale = getLocale()

	const forms = Object.fromEntries(
		[...samplesOf(locale)].map(([category, count]) => [
			category,
			message({ count, number: '{number}' }),
		]),
	)

	return { locale, forms }
}

import { formatAge } from '@sousvide/ui/format'

const AGE = /(?<count>\d+) (?<unit>second|minute|hour|day|week|month|year)s? ago/u

/**
 * YouTube's English "3 days ago" in another language; the rest of the text stays. The age is translated rather
 * than worked out from a date, because the date itself is only an estimate made from this text.
 */
export function localizeAge(text: string, locale: string): string {
	return text.replace(AGE, (age, count: string, unit: Intl.RelativeTimeFormatUnit) =>
		formatAge(Number(count), unit, locale),
	)
}

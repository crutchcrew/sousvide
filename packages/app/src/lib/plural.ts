import { formatCompact, formatExact } from '@sousvide/ui/format'

/** What a count message needs: `count` picks the plural form and `number` is the count as it is shown. */
export interface CountInputs {
	count: number
	number: string
}

/** A count message for the browser: the sentence of every plural form, with `{number}` in the count's place. */
export interface PluralMessage {
	locale: string
	forms: Partial<Record<Intl.LDMLPluralRule, string>>
}

export function exactCount(count: number, locale: string): CountInputs {
	return { count, number: formatExact(count, locale) }
}

/**
 * A count shown as "1.2K". The noun then follows the thousand or the million, not the last digits: Russian
 * writes "1,2 тыс. просмотров" for 1,234 although 1,234 alone takes "просмотра".
 */
export function compactCount(count: number, locale: string): CountInputs {
	const number = formatCompact(count, locale)

	if (count < 1000) {
		return { count, number }
	}

	return { count: count < 999_500 ? 1000 : 1_000_000, number }
}

const rules = new Map<string, Intl.PluralRules>()

function pluralCategory(count: number, locale: string): Intl.LDMLPluralRule {
	const rule = rules.get(locale) ?? new Intl.PluralRules(locale)
	rules.set(locale, rule)

	return rule.select(count)
}

/** The sentence for a count, for a count that is only known in the browser. */
export function pluralText({ locale, forms }: PluralMessage, inputs: CountInputs): string {
	const form = forms[pluralCategory(inputs.count, locale)] ?? forms.other ?? '{number}'

	return form.replaceAll('{number}', () => inputs.number)
}

/** `pluralText` for a count shown in full, which most are. */
export function exactText(message: PluralMessage, count: number): string {
	return pluralText(message, exactCount(count, message.locale))
}

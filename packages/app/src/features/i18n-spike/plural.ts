/** A count message resolved on the server: its text for zero, and one per plural category of the language. */
export interface CountForms {
	zero: string
	forms: Partial<Record<Intl.LDMLPluralRule, string>>
}

const SHOWN = '{shown}'

/* Integers reach every category but the ones some languages keep for fractions and millions. */
const SAMPLES = [...Array.from({ length: 200 }, (_, index) => index + 1), 1_000_000, 0.5, 1.5]

/** Renders `message` once per plural category, leaving a slot for the number the island fills in. */
export function countForms(
	locale: string,
	message: (count: number, shown: string) => string,
): CountForms {
	const rules = new Intl.PluralRules(locale)
	const forms: CountForms['forms'] = {}

	for (const sample of SAMPLES) {
		forms[rules.select(sample)] ??= message(sample, SHOWN)
	}

	return { zero: message(0, SHOWN), forms }
}

export function formatCount(locale: string, { zero, forms }: CountForms, count: number): string {
	if (count === 0) {
		return zero
	}

	const form = forms[new Intl.PluralRules(locale).select(count)] ?? forms.other ?? ''

	return form.replace(SHOWN, () => new Intl.NumberFormat(locale).format(count))
}

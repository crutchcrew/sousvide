import { be } from './be'
import { de } from './de'
import { en, type MessageKey } from './en'
import { es } from './es'
import { format } from './format'
import { fr } from './fr'
import { ja } from './ja'
import type { Locale } from './locales'
import { pl } from './pl'
import { pt } from './pt'
import { ru } from './ru'
import { uk } from './uk'
import { zh } from './zh'

export type { MessageKey } from './en'

const MESSAGES: Record<Locale, Partial<Record<MessageKey, string>>> = {
	en,
	de,
	fr,
	es,
	pt,
	pl,
	ru,
	uk,
	be,
	ja,
	zh,
}

/*
 * A string of the locale, or the English one when the locale has no translation for the key.
 * `{name}` placeholders are replaced from `values`.
 */
export function t(
	locale: Locale,
	key: MessageKey,
	values: Readonly<Record<string, string>> = {},
): string {
	const message = MESSAGES[locale][key] ?? en[key]

	return format(message, values)
}

export function pick<const Keys extends readonly MessageKey[]>(
	locale: Locale,
	keys: Keys,
): Record<Keys[number], string>
export function pick(locale: Locale, keys: readonly MessageKey[]): Record<string, string> {
	return Object.fromEntries(keys.map((key) => [key, MESSAGES[locale][key] ?? en[key]]))
}

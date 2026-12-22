import { IntlMessageFormat } from 'intl-messageformat'

import type { Dictionary, MessageKey, MessageParams } from '../shared/dictionary-types'

/** The fallback's message call: parses the ICU text and formats it, on the server and in the island alike. */
export function translate<Key extends MessageKey>(
	{ locale, dictionary }: { locale: string; dictionary: Pick<Dictionary, Key> },
	key: Key,
	params: MessageParams[Key],
): string {
	const text = new IntlMessageFormat(dictionary[key], locale).format({ ...params })

	return Array.isArray(text) ? text.join('') : text
}

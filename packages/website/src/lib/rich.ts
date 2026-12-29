import { t, type MessageKey } from '#/i18n/index'
import type { Locale } from '#/i18n/locales'

/*
 * A message with markup inside it ("Needs a {compose} and a {env}"): the text around each named
 * placeholder, so the page can put an element where the placeholder was. Translators move
 * placeholders; the page never concatenates sentence parts.
 */
export type RichPart = { text: string } | { slot: string }

const MARK = '\u0001'

export function richParts(locale: Locale, key: MessageKey, slots: readonly string[]): RichPart[] {
	const marked = t(
		locale,
		key,
		Object.fromEntries(slots.map((slot) => [slot, `${MARK}${slot}${MARK}`])),
	)

	return marked.split(MARK).flatMap<RichPart>((piece, index) => {
		if (piece === '') {
			return []
		}

		return index % 2 === 1 ? [{ slot: piece }] : [{ text: piece }]
	})
}

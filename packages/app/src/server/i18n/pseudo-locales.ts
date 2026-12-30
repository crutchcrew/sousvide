import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { parseMessage, serializeMessage } from '@inlang/plugin-icu1'
import * as v from 'valibot'

type Pattern = NonNullable<ReturnType<typeof parseMessage>['variants'][number]['pattern']>

/**
 * Test-only languages, generated from `en.json` whenever the messages are compiled. They show text that
 * skipped the catalog, and layouts that break on longer or right-to-left text. Never offer them to readers.
 */
export const PSEUDO_LOCALES = ['en-XA', 'en-XB'] as const

export type PseudoLocale = (typeof PSEUDO_LOCALES)[number]

const PLAIN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

const ACCENTED = 'áƀçďéƒĝĥíĵķļɱñóþǫŕšţúṽŵẋýžÅƁÇĎÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ'

const FILLER = 'one two three four five six seven eight nine ten '

/* U+2068 and U+2069, invisible, isolate a value from the text around it. The test skips what is between them. */
const VALUE_START = '\u2068'

const VALUE_END = '\u2069'

function accent(text: string): string {
	return text.replaceAll(/[A-Za-z]/gu, (letter) => ACCENTED[PLAIN.indexOf(letter)] ?? letter)
}

/** Reverses how each word is displayed, and leaves the characters in order for screen readers and tests. */
function mirror(text: string): string {
	return text.replaceAll(/\S+/gu, '\u200F\u202E$&\u202C\u200F')
}

/** Translations of short labels are often twice as long as English; those of sentences, a third or so. */
function filler(length: number): string {
	const extra = Math.ceil(Math.max(length * 0.4, Math.min(length, 10)))

	return FILLER.repeat(Math.ceil(extra / FILLER.length))
		.slice(0, extra)
		.trimEnd()
}

function accentPattern(pattern: Pattern): Pattern {
	const length = pattern.reduce(
		(total, part) => total + (part.type === 'text' ? part.value.length : 0),
		0,
	)

	return [
		{ type: 'text', value: '[' },
		...pattern.flatMap((part): Pattern => {
			if (part.type === 'text') {
				return [{ type: 'text', value: accent(part.value) }]
			}

			return part.type === 'expression'
				? [{ type: 'text', value: VALUE_START }, part, { type: 'text', value: VALUE_END }]
				: [part]
		}),
		{ type: 'text', value: ` ${accent(filler(length))}]` },
	]
}

function mirrorPattern(pattern: Pattern): Pattern {
	return pattern.map((part) =>
		part.type === 'text' ? { type: 'text', value: mirror(part.value) } : part,
	)
}

/** An English ICU message in a pseudo-language, with the same parameters and plural forms. */
export function pseudoLocalize(locale: PseudoLocale, id: string, source: string): string {
	const { declarations, selectors, variants } = parseMessage({
		messageSource: source,
		bundleId: id,
		locale: 'en',
	})

	const rewrite = locale === 'en-XA' ? accentPattern : mirrorPattern

	return serializeMessage({
		bundle: { id, declarations },
		message: { id, bundleId: id, locale, selectors },
		variants: variants.map(({ matches = [], pattern = [] }, index) => ({
			id: `${index}`,
			messageId: id,
			matches,
			pattern: rewrite(pattern),
		})),
	})
}

/** Writes each pseudo-language's catalog beside `en.json`. A file that is up to date is left alone, so cached tasks stay cached. */
export function writePseudoLocales(directory: string): void {
	// Synchronous, because Paraglide loads its config that way
	const english = v.parse(
		v.record(v.string(), v.string()),
		JSON.parse(readFileSync(`${directory}/en.json`, 'utf8')),
	)

	for (const locale of PSEUDO_LOCALES) {
		const path = `${directory}/${locale}.json`

		const messages = Object.entries(english).map(([id, source]) => [
			id,
			pseudoLocalize(locale, id, source),
		])

		const catalog = `${JSON.stringify(Object.fromEntries(messages), null, '\t')}\n`

		if (!existsSync(path) || readFileSync(path, 'utf8') !== catalog) {
			writeFileSync(path, catalog)
		}
	}
}

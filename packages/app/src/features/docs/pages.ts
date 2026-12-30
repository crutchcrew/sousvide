import { LANGUAGE_TAGS, LOCALES, type Locale } from '@sousvide/website/i18n/locales'
import { PAGE_SLUGS } from '@sousvide/website/sidebar'

export interface DocPage<Entry> {
	slug: string
	/** The language the page is written in: English when it has no translation. */
	contentLocale: Locale
	entry: Entry
}

/**
 * The documentation's name for an interface language, given as a BCP 47 tag: `pt-BR` is `pt`, `zh-Hans` is
 * `zh`. A language without documentation, such as `zh-Hant`, reads the English pages.
 */
export function docsLocale(tag: string): Locale {
	return LOCALES.find((locale) => `${tag}-`.startsWith(`${LANGUAGE_TAGS[locale]}-`)) ?? 'en'
}

/** Every page the sidebar lists, in reading order, each in English when the language lacks it. */
export function pagesIn<Entry>(
	entries: ReadonlyMap<string, Entry>,
	locale: Locale,
): DocPage<Entry>[] {
	return PAGE_SLUGS.map((slug) => {
		const translation = entries.get(`${locale}/${slug}`)
		const entry = translation ?? entries.get(`en/${slug}`)

		if (entry === undefined) {
			throw new Error(`The sidebar lists ${slug}, but content/en/${slug}.md is missing`)
		}

		return { slug, contentLocale: translation === undefined ? 'en' : locale, entry }
	})
}

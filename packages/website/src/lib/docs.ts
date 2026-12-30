import { getCollection, type CollectionEntry } from 'astro:content'

import { DEFAULT_LOCALE, LOCALES, type Locale } from '#/i18n/locales'
import type { LlmsPage } from '#/llms'
import type { SearchPage } from '#/search'
import { PAGE_SLUGS } from '#/sidebar'

export type DocEntry = CollectionEntry<'docs'>

export interface DocPage {
	slug: string
	locale: Locale
	/** The locale the content is written in: English when the page is not translated yet. */
	contentLocale: Locale
	entry: DocEntry
	translated: boolean
}

async function loadEntries(): Promise<Map<string, DocEntry>> {
	const entries = await getCollection('docs')

	// An empty collection means the content path is wrong; a site with no docs must not build.
	if (entries.length === 0) {
		throw new Error('The docs collection is empty: check the content path in src/content.config.ts')
	}

	return new Map(entries.map((entry) => [entry.id, entry]))
}

function pagesOf(entries: Map<string, DocEntry>, locale: Locale): DocPage[] {
	return PAGE_SLUGS.map((slug) => {
		const own = entries.get(`${locale}/${slug}`)
		const entry = own ?? entries.get(`${DEFAULT_LOCALE}/${slug}`)

		if (!entry) {
			throw new Error(
				`The sidebar lists ${slug}, but content/${DEFAULT_LOCALE}/${slug}.md is missing`,
			)
		}

		return {
			slug,
			locale,
			contentLocale: own ? locale : DEFAULT_LOCALE,
			entry,
			translated: own !== undefined,
		}
	})
}

/** Every sidebar page for a locale, falling back to the English entry for the ones not translated. */
export async function docPages(locale: Locale): Promise<DocPage[]> {
	return pagesOf(await loadEntries(), locale)
}

/** The pages of every locale, for building routes. */
export async function allDocPages(): Promise<DocPage[]> {
	const entries = await loadEntries()

	return LOCALES.flatMap((locale) => pagesOf(entries, locale))
}

/** The shape `#/search` takes: the same page plus its short sidebar name. */
export function toSearchPage(page: DocPage): SearchPage {
	return { ...toLlmsPage(page), sidebarLabel: page.entry.data.sidebarLabel }
}

/** The shape `#/llms` takes. */
export function toLlmsPage(page: DocPage): LlmsPage {
	return {
		slug: page.slug,
		title: page.entry.data.title,
		description: page.entry.data.description,
		body: page.entry.body ?? '',
	}
}

/** The locales that have the page in their own language: English always does. */
export async function localesWithPage(slug: string): Promise<Locale[]> {
	const pages = await allDocPages()

	return pages.filter((page) => page.slug === slug && page.translated).map((page) => page.locale)
}

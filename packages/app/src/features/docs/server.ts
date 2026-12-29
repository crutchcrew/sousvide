import type { Locale } from '@sousvide/website/i18n/locales'
import type { LlmsOptions, LlmsPage } from '@sousvide/website/llms'
import type { SearchPage } from '@sousvide/website/search'
import { getCollection, type CollectionEntry } from 'astro:content'

import { publicUrl } from '../../server/public-url'
import { pagesIn, type DocPage as PageOf } from './pages'

export type DocPage = PageOf<CollectionEntry<'docs'>>

/** Every page of the documentation in a language. A page file the sidebar doesn't list is not served. */
export async function docPages(locale: Locale): Promise<DocPage[]> {
	const collection = await getCollection('docs')

	return pagesIn(new Map(collection.map((entry) => [entry.id, entry])), locale)
}

export function toLlmsPage({ slug, entry }: DocPage): LlmsPage {
	return {
		slug,
		title: entry.data.title,
		description: entry.data.description,
		body: entry.body ?? '',
	}
}

/** The search index takes the same page plus its short sidebar name. */
export function toSearchPage(page: DocPage): SearchPage {
	return { ...toLlmsPage(page), sidebarLabel: page.entry.data.sidebarLabel }
}

/** Absolute links in `llms.txt` and the Markdown pages: the public origin behind a proxy, else the request's. */
export function llmsOptions(requestUrl: URL): LlmsOptions {
	return { origin: new URL(publicUrl('/', requestUrl)).origin }
}

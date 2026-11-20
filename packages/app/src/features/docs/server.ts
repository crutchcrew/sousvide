import type { LlmsOptions, LlmsPage } from '@sousvide/website/llms'
import type { SearchPage } from '@sousvide/website/search'
import { PAGE_SLUGS } from '@sousvide/website/sidebar'
import { getCollection, type CollectionEntry } from 'astro:content'

import { publicUrl } from '../../server/public-url'

export type DocEntry = CollectionEntry<'docs'>

export interface DocPage {
	slug: string
	entry: DocEntry
}

/** Every page the sidebar lists, in reading order. A page file the sidebar doesn't list is not served. */
export async function docPages(): Promise<DocPage[]> {
	const collection = await getCollection('docs')

	const entries = new Map(collection.map((entry) => [entry.id, entry]))

	return PAGE_SLUGS.map((slug) => {
		const entry = entries.get(slug)

		if (entry === undefined) {
			throw new Error(`The sidebar lists ${slug}, but content/en/${slug}.md is missing`)
		}

		return { slug, entry }
	})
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

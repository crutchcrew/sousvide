import { t } from './i18n'
import type { Locale } from './i18n/locales'
import { extractHeadings, plainText, type PageHeading } from './page-text'
import { sectionOf } from './sidebar'

export interface SearchPage {
	slug: string
	title: string
	/** A shorter name for lists, when the page has one. */
	sidebarLabel?: string
	description: string
	/** Markdown without the frontmatter. */
	body: string
}

export interface SearchEntry {
	slug: string
	title: string
	/** The short name to show in lists instead of the title, when the page has one. */
	label?: string
	description: string
	/** The sidebar section label in the index's language. */
	section: string
	headings: PageHeading[]
	text: string
}

/** The data the client-side search dialog loads: one entry per page, in the order given. */
export function buildSearchIndex(
	pages: readonly SearchPage[],
	locale: Locale = 'en',
): SearchEntry[] {
	return pages.map((page) => {
		const section = sectionOf(page.slug)

		return {
			slug: page.slug,
			title: page.title,
			label: page.sidebarLabel,
			description: page.description,
			section: section ? t(locale, section.label) : '',
			headings: extractHeadings(page.body),
			text: plainText(page.body),
		}
	})
}

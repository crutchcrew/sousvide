import { describe, expect, it } from 'bun:test'

import { PAGE_SLUGS } from '@sousvide/website/sidebar'

import { docsLocale, pagesIn } from './pages'

describe('documentation languages', () => {
	it.each([
		['en', 'en'],
		['de', 'de'],
		['de-AT', 'de'],
		['pt-BR', 'pt'],
		['zh-Hans', 'zh'],
		// The Chinese pages are Simplified, and nothing is written in Arabic
		['zh-Hant', 'en'],
		['ar', 'en'],
	] as const)('an interface in %s reads the %s pages', (tag, locale) => {
		expect(docsLocale(tag)).toBe(locale)
	})

	it('a page without a translation is in English, and the others keep their language', () => {
		const english = PAGE_SLUGS.map((slug) => [`en/${slug}`, `${slug} in English`] as const)
		const entries = new Map([...english, ['de/install/docker', 'Docker auf Deutsch']])
		const pages = pagesIn(entries, 'de')

		expect(pages.map((page) => page.slug)).toEqual([...PAGE_SLUGS])
		expect(pages.filter((page) => page.contentLocale === 'de')).toEqual([
			{ slug: 'install/docker', contentLocale: 'de', entry: 'Docker auf Deutsch' },
		])
		expect(pages.find((page) => page.slug === 'install/source')).toEqual({
			slug: 'install/source',
			contentLocale: 'en',
			entry: 'install/source in English',
		})
	})
})

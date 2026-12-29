import { Glob } from 'bun'
import { describe, expect, it } from 'bun:test'

import { en } from './i18n/en'
import { LOCALES } from './i18n/locales'
import { neighbours, PAGE_SLUGS, sectionOf, SIDEBAR } from './sidebar'

const contentDirectory = new URL('../content/', import.meta.url).pathname

function slugsOnDisk(locale: string): string[] {
	// A locale without translated pages has no directory.
	try {
		return [...new Glob('**/*.md').scanSync({ cwd: `${contentDirectory}${locale}` })]
			.map((path) => path.replace(/\.md$/u, ''))
			.toSorted()
	} catch {
		return []
	}
}

describe('sidebar', () => {
	it('lists every English page exactly once', () => {
		expect(PAGE_SLUGS.toSorted()).toEqual(slugsOnDisk('en'))
	})

	it('every section label is an English string', () => {
		expect(SIDEBAR.filter((section) => !(section.label in en))).toEqual([])
	})

	it('translated pages have an English original', () => {
		const english = new Set(slugsOnDisk('en'))

		for (const locale of LOCALES.filter((candidate) => candidate !== 'en')) {
			expect(slugsOnDisk(locale).filter((slug) => !english.has(slug))).toEqual([])
		}
	})

	it('finds the section and the neighbours of a page', () => {
		expect(sectionOf('operate/backups')?.id).toBe('operate')
		expect(sectionOf('missing')).toBeUndefined()

		expect(neighbours('index')).toEqual({
			previous: undefined,
			next: 'getting-started/quick-start',
		})

		expect(neighbours('getting-started/quick-start').previous).toBe('index')
		expect(neighbours('ai/llms-txt').next).toBeUndefined()
		expect(neighbours('missing')).toEqual({ previous: undefined, next: undefined })
	})
})

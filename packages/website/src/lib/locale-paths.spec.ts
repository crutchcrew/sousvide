import { describe, expect, it } from 'bun:test'

import { localeParam, localizedPath, switchLocalePath } from './locale-paths'

const locales = ['en', 'de'] as const

describe('locale paths', () => {
	describe('localizedPath', () => {
		it('prefixes only the other locales', () => {
			expect(localizedPath('en', '/docs/install/docker')).toBe('/docs/install/docker')
			expect(localizedPath('de', '/docs/install/docker')).toBe('/de/docs/install/docker')
			expect(localizedPath('de', '/')).toBe('/de/')
		})
	})

	describe('switchLocalePath', () => {
		it('keeps the current page', () => {
			expect(switchLocalePath('/docs/use/library', locales, 'de')).toBe('/de/docs/use/library')
			expect(switchLocalePath('/de/docs/use/library', locales, 'en')).toBe('/docs/use/library')
			expect(switchLocalePath('/de/', locales, 'en')).toBe('/')
			expect(switchLocalePath('/de', locales, 'en')).toBe('/')
		})

		it('does not mistake a two-letter page for a locale', () => {
			expect(switchLocalePath('/ai/skills', locales, 'de')).toBe('/de/ai/skills')
		})
	})

	describe('localeParam', () => {
		it('is empty for the default locale', () => {
			expect(localeParam('en')).toBeUndefined()
			expect(localeParam('de')).toBe('de')
		})
	})
})

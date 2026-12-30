import { describe, expect, it } from 'bun:test'

import { resolveLocale, type LocaleSources } from './locale'
import { OFFERED_LOCALES } from './offered-locales'
import { locales } from './paraglide/runtime'
import { PSEUDO_LOCALES } from './pseudo-locales'

const OFFERED = ['en', 'ar', 'de', 'pt-BR', 'ru', 'zh-Hans', 'zh-Hant']

function resolve(sources: Partial<LocaleSources>, offered = OFFERED): string {
	return resolveLocale(
		{ query: null, account: null, cookie: null, acceptLanguage: null, ...sources },
		offered,
	)
}

describe('request language', () => {
	it('takes the query, then the account, the cookie, Accept-Language and English', () => {
		const sources = { query: 'ar', account: 'de', cookie: 'ru', acceptLanguage: 'pt-BR' }

		expect(resolve(sources)).toBe('ar')
		expect(resolve({ ...sources, query: null })).toBe('de')
		expect(resolve({ ...sources, query: null, account: null })).toBe('ru')
		expect(resolve({ acceptLanguage: 'pt-BR' })).toBe('pt-BR')
		expect(resolve({})).toBe('en')
	})

	it.each(['fr', 'zh_CN', 'not a tag', '', '*', '../ar'])(
		'passes %j on to the next source, as it is not offered or not BCP 47',
		(tag) => {
			expect(resolve({ query: tag, cookie: 'ru' })).toBe('ru')
			expect(resolve({ query: tag })).toBe('en')
		},
	)

	it.each([
		['pt-BR', 'pt-BR'],
		['PT-br', 'pt-BR'],
		['de-AT', 'de'],
		['zh-CN', 'zh-Hans'],
		['zh-TW', 'zh-Hant'],
		['zh-HK', 'zh-Hant'],
		['zh-Hant-HK', 'zh-Hant'],
		// Another region's text is not a fallback
		['pt-PT', 'en'],
	])('matches %s to %s', (tag, locale) => {
		expect(resolve({ query: tag })).toBe(locale)
	})

	it('prefers the exact tag, then the language, then the alias', () => {
		expect(resolve({ query: 'zh-CN' }, ['en', 'zh-Hans', 'zh', 'zh-CN'])).toBe('zh-CN')
		expect(resolve({ query: 'zh-CN' }, ['en', 'zh-Hans', 'zh'])).toBe('zh')
	})

	it.each([
		['ru;q=0.5, de;q=0.9', 'de'],
		['fr, ar;q=0.8, ru;q=0.7', 'ar'],
		['en-US,en;q=0.9,ar;q=0.8', 'en'],
		['ar;q=0, *;q=0.5', 'en'],
		['ar;q=high', 'en'],
	])('reads the weights of Accept-Language: %s', (acceptLanguage, locale) => {
		expect(resolve({ acceptLanguage })).toBe(locale)
	})

	it('never selects a language that has a catalog but is not on the allow-list', () => {
		const hidden = locales.filter((locale) => !OFFERED_LOCALES.includes(locale))

		for (const tag of hidden) {
			expect(resolve({ query: tag, cookie: tag, acceptLanguage: tag }, [...OFFERED_LOCALES])).toBe(
				'en',
			)
		}
	})

	it('never offers the test-only languages', () => {
		expect(PSEUDO_LOCALES.filter((tag) => OFFERED_LOCALES.includes(tag))).toEqual([])
	})

	/* Paraglide falls back from a tag to its shorter ones, not across an alias, so a `zh-CN` catalog would skip `zh-Hans`. */
	it('names every catalog by its canonical tag, never by one an alias stands for', () => {
		expect(Intl.getCanonicalLocales([...locales])).toEqual([...locales])
		expect(locales.filter((tag) => ['zh-CN', 'zh-HK', 'zh-TW'].includes(tag))).toEqual([])
	})
})

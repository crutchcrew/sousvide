import { describe, expect, it } from 'bun:test'

import { pick, t } from '.'
import { be } from './be'
import { de } from './de'
import { en } from './en'
import { es } from './es'
import { fr } from './fr'
import { ja } from './ja'
import { isLocale, LOCALES } from './locales'
import { pl } from './pl'
import { pt } from './pt'
import { ru } from './ru'
import { uk } from './uk'
import { zh } from './zh'

const TRANSLATIONS = { de, fr, es, pt, pl, ru, uk, be, ja, zh }

function placeholders(message: string): string[] {
	return (message.match(/\{\w+\}/gu) ?? []).toSorted()
}

describe('i18n', () => {
	describe('messages', () => {
		it('every locale translates exactly the English keys', () => {
			const englishKeys = Object.keys(en).toSorted()

			for (const messages of Object.values(TRANSLATIONS)) {
				expect(Object.keys(messages).toSorted()).toEqual(englishKeys)
			}
		})

		it('every translation keeps the placeholders of its English string', () => {
			for (const messages of Object.values(TRANSLATIONS)) {
				const translated = new Map(Object.entries(messages))

				for (const [key, message] of Object.entries(en)) {
					expect([key, placeholders(translated.get(key) ?? '')]).toEqual([
						key,
						placeholders(message),
					])
				}
			}
		})

		it('has a translation for every locale but English', () => {
			expect(Object.keys(TRANSLATIONS).toSorted()).toEqual(
				LOCALES.filter((locale) => locale !== 'en').toSorted(),
			)
		})

		it('every English string is non-empty', () => {
			expect(Object.entries(en).filter(([, message]) => message.trim() === '')).toEqual([])
		})
	})

	describe('pick', () => {
		it('returns only the requested localized strings without formatting placeholders', () => {
			expect(pick('de', ['docs.next', 'docs.versionBanner'])).toEqual({
				'docs.next': t('de', 'docs.next'),
				'docs.versionBanner': t('de', 'docs.versionBanner'),
			})
			expect(pick('en', [])).toEqual({})
		})

		it('falls back to English for a missing translation', () => {
			const key = 'docs.next'
			const translated = de[key]

			try {
				Object.defineProperty(de, key, { value: undefined, configurable: true })
				expect(pick('de', [key])).toEqual({ [key]: en[key] })
			} finally {
				Object.defineProperty(de, key, { value: translated, configurable: true })
			}
		})
	})

	describe('t', () => {
		it('returns the translation when the locale has one', () => {
			expect(t('de', 'docs.next')).toBe('Weiter')
		})

		it('fills placeholders and leaves unknown ones', () => {
			expect(t('en', 'docs.versionBanner', { version: '0.1.0' })).toBe(
				'You are reading the documentation for version 0.1.0.',
			)

			expect(t('en', 'docs.versionBanner')).toContain('{version}')
		})
	})

	it('zh display strings set with keep-all carry phrase-break hints', () => {
		// The landing and compare styles set these with `word-break: keep-all`: they break only at U+200B.
		const keys = [
			'home.hero.title',
			'home.statement.first',
			'home.f1.title',
			'home.f2.title',
			'home.f3.title',
			'home.f4.title',
			'home.f5.title',
			'home.f6.title',
			'home.ai.title',
			'home.close.title',
			'compare.title',
		] as const

		expect(
			keys.filter(
				(key) =>
					(t('zh', key).match(/\p{Script=Han}/gu) ?? []).length > 8 &&
					!t('zh', key).includes('\u200B'),
			),
		).toEqual([])
	})

	it('isLocale accepts only the supported locales', () => {
		expect([isLocale('en'), isLocale('de'), isLocale('uk'), isLocale('xx'), isLocale('')]).toEqual([
			true,
			true,
			true,
			false,
			false,
		])
	})
})

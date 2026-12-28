import { describe, expect, it } from 'bun:test'

import { exactText } from '#/lib/plural'
import { inLocale } from '#tests/helpers/locale'

import { compactCount, exactCount, pluralMessage } from './format'
import * as m from './paraglide/messages'
import { localizeYoutubeText } from './youtube-text'

describe('request formatting', () => {
	it.each([
		['en', 1, '1 video'],
		['en', 1234, '1,234 videos'],
		['ar', 3, '3 فيديوهات'],
		['ar', 11, '11 فيديو'],
	])('writes a count in %s: %d', (locale, count, text) => {
		expect<string>(inLocale(locale, () => m.videos_count(exactCount(count)))).toBe(text)
	})

	it.each(['en', 'ar'])('gives the browser every form the server would pick, in %s', (locale) => {
		inLocale(locale, () => {
			const message = pluralMessage(m.replies_count)

			for (const count of [0, 1, 2, 3, 10, 11, 99, 100, 101, 1_000_000]) {
				expect(exactText(message, count)).toBe(m.replies_count(exactCount(count)))
			}
		})
	})

	it('shortens a count with the rounding it always had', () => {
		expect<string>(inLocale('en', () => m.views_count(compactCount(123_456)))).toBe('123K views')
		expect<string>(inLocale('en', () => m.views_count(compactCount(999_999)))).toBe('1M views')
	})

	describe('text YouTube wrote in English', () => {
		it.each([
			['1.23M subscribers', '1.2M subscribers'],
			['1 subscriber', '1 subscriber'],
			['1,234 votes', '1,234 votes'],
			['3 days ago (edited)', '3 days ago (edited)'],
			['Updated today', 'Updated today'],
		])('keeps %j in English', (text, expected) => {
			expect(inLocale('en', () => localizeYoutubeText(text))).toBe(expected)
		})

		it.each([
			['3 subscribers', '3 مشتركين'],
			['3 days ago', 'قبل 3 أيام'],
			['Updated today', 'Updated today'],
		])('writes %j in Arabic', (text, expected) => {
			expect(inLocale('ar', () => localizeYoutubeText(text))).toBe(expected)
		})
	})
})

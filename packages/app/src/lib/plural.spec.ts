import { describe, expect, it } from 'bun:test'

import { compactCount, pluralText, type PluralMessage } from './plural'

const views: PluralMessage = {
	locale: 'ru',
	forms: {
		one: '{number} просмотр',
		few: '{number} просмотра',
		many: '{number} просмотров',
		other: '{number} просмотра',
	},
}

describe('plural messages in the browser', () => {
	it.each([
		[21, '21 просмотр'],
		[3, '3 просмотра'],
		// 1,234 alone would take "просмотра", but the noun follows the thousand
		[1234, '1,2 тыс. просмотров'],
		[2_000_000, '2 млн просмотров'],
	])('picks the form of %d as it is shown', (count, text) => {
		// Intl puts no-break spaces between the parts of a number
		expect(pluralText(views, compactCount(count, 'ru')).replaceAll(/\s/gu, ' ')).toBe(text)
	})
})

import { describe, expect, it } from 'bun:test'

import { queue_count as queueCount } from '#/lib/paraglide/messages'
import { locales } from '#/lib/paraglide/runtime'

import { countForms, formatCount } from './plural'

describe('countForms', () => {
	it.each([...locales])('matches the message for every count in %s', (locale) => {
		const forms = countForms(locale, (count, shown) => queueCount({ count, shown }, { locale }))

		for (const count of [0, 1, 2, 4, 5, 11, 21, 22, 25, 101, 1500, 1_000_000]) {
			const shown = new Intl.NumberFormat(locale).format(count)

			expect(formatCount(locale, forms, count)).toBe(queueCount({ count, shown }, { locale }))
		}
	})
})

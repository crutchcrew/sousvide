import { describe, expect, it } from 'bun:test'

import { pseudoLocalize } from './pseudo-locales'

describe('test-only languages', () => {
	it('accents and lengthens a message', () => {
		expect(pseudoLocalize('en-XA', 'key', 'Go home')).toBe('[Ĝó ĥóɱé óñé ţŵó]')
	})

	it('mirrors each word of a message', () => {
		expect(pseudoLocalize('en-XB', 'key', 'Go home')).toBe(
			'\u200F\u202EGo\u202C\u200F \u200F\u202Ehome\u202C\u200F',
		)
	})

	it('keeps parameters, plural forms and quoted text, and marks where a value starts and ends', () => {
		const source = "{count, plural, =0 {None} one {# of {name}} other {It''s '{'#'}'}}"

		expect(pseudoLocalize('en-XA', 'key', source)).toBe(
			"[{count, plural, =0 {Ñóñé óñé]} one {\u2068#\u2069 óƒ \u2068{name}\u2069 óñé]} other {Îţ''š '{'\u2068#\u2069'}' óñé ţŵó]}}",
		)
	})
})

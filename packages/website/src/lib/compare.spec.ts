import { file } from 'bun'
import { describe, expect, it } from 'bun:test'

import { LOCALES } from '../i18n/locales'
import { parseCompare, tradeOffs } from './compare'

const MARKETING = new URL('../../marketing/', import.meta.url).pathname

describe('compare', () => {
	it('every locale has the parts the /compare page lays out', async () => {
		const layouts = await Promise.all(
			LOCALES.map(async (locale) => {
				const source = await file(`${MARKETING}${locale}/compare.md`).text()
				const page = parseCompare(source.replace(/^---\n[\s\S]*?\n---\n/u, ''))
				const trade = tradeOffs(page.differences.parts[4] ?? { title: '', body: '' })

				return {
					locale,
					rows: page.rows.length,
					columns: page.columns.length,
					summary: page.differences.intro !== '',
					differences: page.differences.parts.length,
					reasons: page.why.reasons.filter((reason) => reason.title !== '' && reason.body !== '')
						.length,
					tradeOffs: trade.items.filter((item) => item.title !== '' && item.body !== '').length,
					outro: page.why.outro !== '',
				}
			}),
		)

		expect(layouts).toEqual(
			LOCALES.map((locale) => ({
				locale,
				rows: 12,
				columns: 8,
				summary: true,
				differences: 7,
				reasons: 5,
				tradeOffs: 4,
				outro: true,
			})),
		)
	})

	it('zh bento headings longer than eight characters carry phrase-break hints', async () => {
		const source = await file(`${MARKETING}zh/compare.md`).text()
		const page = parseCompare(source.replace(/^---\n[\s\S]*?\n---\n/u, ''))

		// The cards (`.bento h3`) set zh with keep-all: they break only at U+200B.
		const headings = [
			...page.differences.parts.slice(0, 4).map((part) => part.title),
			...page.why.reasons.map((reason) => reason.title),
		]

		expect(headings.filter((title) => longWithoutHints(title))).toEqual([])
	})
})

function longWithoutHints(text: string): boolean {
	return (text.match(/\p{Script=Han}/gu) ?? []).length > 8 && !text.includes('\u200B')
}

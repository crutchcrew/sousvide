import { describe, expect, it } from 'bun:test'

import { extractHeadings, plainText } from './page-text'
import { buildSearchIndex } from './search'

const body = [
	'Intro with [a link](other.md) and `code`.',
	'',
	'## Volumes',
	'',
	'| Variable | Purpose |',
	'| -------- | ------- |',
	'| `PORT`   | Port.   |',
	'',
	'```sh',
	'# not a heading',
	'docker run --name sousvide',
	'```',
	'',
	'### Volumes',
	'',
	'- **Bold** item',
	'',
].join('\n')

describe('search', () => {
	describe('page text', () => {
		it('lists headings with the ids the page gives them, ignoring code', () => {
			expect(extractHeadings(body)).toEqual([
				{ id: 'volumes', text: 'Volumes' },
				{ id: 'volumes-1', text: 'Volumes' },
			])
		})

		it('flattens Markdown to one trimmed line', () => {
			expect(plainText(body)).toBe(
				'Intro with a link and code. Volumes Variable Purpose PORT Port. # not a heading docker run --name sousvide Volumes Bold item',
			)
		})
	})

	describe('buildSearchIndex', () => {
		it('has one entry per page with its section', () => {
			expect(
				buildSearchIndex([
					{ slug: 'install/docker', title: 'Docker', description: 'Run it.', body },
				]),
			).toEqual([
				{
					slug: 'install/docker',
					title: 'Docker',
					description: 'Run it.',
					section: 'Install',
					headings: [
						{ id: 'volumes', text: 'Volumes' },
						{ id: 'volumes-1', text: 'Volumes' },
					],
					text: plainText(body),
				},
			])
		})

		it('labels the section in the locale', () => {
			const [entry] = buildSearchIndex(
				[{ slug: 'install/docker', title: 'Docker', description: 'Run it.', body: '' }],
				'de',
			)

			expect(entry.section).toBe('Installation')
		})
	})
})

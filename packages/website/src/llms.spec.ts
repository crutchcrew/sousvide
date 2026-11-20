import { describe, expect, it } from 'bun:test'

import { buildLlmsFullTxt, buildLlmsTxt, buildPageMarkdown, type LlmsPage } from './llms'
import { PAGE_SLUGS } from './sidebar'

const options = { origin: 'https://example.org/' }

const pages: LlmsPage[] = PAGE_SLUGS.map((slug) => ({
	slug,
	title: `Title of ${slug}`,
	description: `About ${slug}.`,
	body: `Body of ${slug}.\n`,
}))

const dockerPage: LlmsPage = {
	slug: 'install/docker',
	title: 'Docker',
	description: 'Run it.',
	body: [
		'See [proxy](reverse-proxy.md#caddy), [backups](../operate/backups.md) and [site](https://x.org/a.md).',
		'',
		'```md',
		'[kept](source.md)',
		'```',
		'',
		'And [intro](../index.md).',
		'',
	].join('\n'),
}

describe('llms', () => {
	describe('buildLlmsTxt', () => {
		const text = buildLlmsTxt(pages, options)

		it('starts with the title, a summary quote and the first section', () => {
			const lines = text.split('\n')

			expect(lines[2]).toStartWith('> sousvide is a self-hosted')

			expect([...lines.slice(0, 2), ...lines.slice(3, 7)]).toEqual([
				'# sousvide',
				'',
				'',
				'## Getting started',
				'',
				'- [Title of index](https://example.org/docs/index.md): About index.',
			])
		})

		it('lists a section per sidebar section, with the skippable pages under Optional', () => {
			expect([...text.matchAll(/^## .*$/gmu)].map((match) => match[0])).toEqual([
				'## Getting started',
				'## Install',
				'## Configure',
				'## Operate',
				'## Use',
				'## Troubleshooting',
				'## Reference',
				'## Optional',
			])

			expect(text.split('## Optional')[1]).toBe(
				[
					'',
					'',
					'- [Title of ai/skills](https://example.org/docs/ai/skills.md): About ai/skills.',
					'- [Title of ai/llms-txt](https://example.org/docs/ai/llms-txt.md): About ai/llms-txt.',
					'',
				].join('\n'),
			)
		})

		it('fails when the sidebar lists a page that is missing', () => {
			expect(() => buildLlmsTxt(pages.slice(1), options)).toThrow('there is no such page')
		})
	})

	describe('buildPageMarkdown', () => {
		it('prepends the title and description and makes page links absolute', () => {
			expect(buildPageMarkdown(dockerPage, options)).toBe(
				[
					'# Docker',
					'',
					'> Run it.',
					'',
					'See [proxy](https://example.org/docs/install/reverse-proxy.md#caddy), [backups](https://example.org/docs/operate/backups.md) and [site](https://x.org/a.md).',
					'',
					'```md',
					'[kept](source.md)',
					'```',
					'',
					'And [intro](https://example.org/docs/index.md).',
					'',
				].join('\n'),
			)
		})

		it('uses the origin of an instance', () => {
			expect(
				buildPageMarkdown(
					{ ...dockerPage, body: '[a](source.md)' },
					{ origin: 'http://localhost:7676' },
				),
			).toContain('[a](http://localhost:7676/docs/install/source.md)')
		})

		it('links a translation to the pages of its own locale', () => {
			expect(
				buildPageMarkdown(
					{ ...dockerPage, body: '[a](reverse-proxy.md#caddy)' },
					{ ...options, locale: 'de' },
				),
			).toContain('[a](https://example.org/de/docs/install/reverse-proxy.md#caddy)')
		})
	})

	describe('buildLlmsFullTxt', () => {
		const text = buildLlmsFullTxt(pages, options)

		it('holds every page in sidebar order with its title and source', () => {
			expect([...text.matchAll(/^# .*$/gmu)].map((match) => match[0])).toEqual(
				PAGE_SLUGS.map((slug) => `# Title of ${slug}`),
			)

			expect(
				text.startsWith(
					'# Title of index\n\nSource: https://example.org/docs\n\n> About index.\n\nBody of index.\n\n# Title of getting-started/quick-start',
				),
			).toBe(true)
		})
	})
})

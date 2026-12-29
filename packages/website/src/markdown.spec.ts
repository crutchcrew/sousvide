import { describe, expect, it } from 'bun:test'

import rehypeStringify from 'rehype-stringify'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { codeToHtml } from 'shiki'
import { unified } from 'unified'
import { VFile } from 'vfile'

import {
	codeHighlighting,
	rehypeExternalLinks,
	rehypeHeadingAnchors,
	remarkCallouts,
	remarkRewriteLinks,
} from './markdown'
import { extractHeadings } from './page-text'

async function render(
	markdown: string,
	path = '/repo/content/en/install/docker.md',
): Promise<string> {
	const file = await unified()
		.use(remarkParse)
		.use(remarkRewriteLinks)
		.use(remarkCallouts)
		.use(remarkRehype)
		.use(rehypeHeadingAnchors)
		.use(rehypeExternalLinks)
		.use(rehypeStringify)
		.process(new VFile({ path, value: markdown }))

	return file.toString()
}

describe('markdown pipeline', () => {
	describe('link rewriting', () => {
		it('turns relative .md links into routes and keeps the hash', async () => {
			expect(
				await render(
					'[a](reverse-proxy.md#caddy) [b](../operate/backups.md) [c](../index.md) [d](./source.md)',
				),
			).toBe(
				'<p><a href="/docs/install/reverse-proxy#caddy">a</a> <a href="/docs/operate/backups">b</a> <a href="/docs">c</a> <a href="/docs/install/source">d</a></p>',
			)
		})

		it('leaves external, anchor, absolute and non-page links alone', async () => {
			const html = await render(
				'[a](https://github.com/x/y/blob/main/README.md) [b](#volumes) [c](/healthz) [d](mailto:a@b.c) [e](../../compose.yaml)',
			)

			expect(html).toContain('href="https://github.com/x/y/blob/main/README.md"')
			expect(html).toContain('href="#volumes"')
			expect(html).toContain('href="/healthz"')
			expect(html).toContain('href="mailto:a@b.c"')
			expect(html).toContain('href="../../compose.yaml"')
		})

		it('links to routes of the page locale', async () => {
			const file = await unified()
				.use(remarkParse)
				.use(remarkRewriteLinks)
				.use(remarkRehype)
				.use(rehypeStringify)
				.process(new VFile({ path: '/repo/content/de/index.md', value: '[a](install/docker.md)' }))

			expect(file.toString()).toBe('<p><a href="/de/docs/install/docker">a</a></p>')
		})

		it('links to the routes of `linkLocale` from a page in any language', async () => {
			const file = await unified()
				.use(remarkParse)
				.use(remarkRewriteLinks, { linkLocale: 'en' })
				.use(remarkRehype)
				.use(rehypeStringify)
				.process(new VFile({ path: '/repo/content/de/index.md', value: '[a](install/docker.md)' }))

			expect(file.toString()).toBe('<p><a href="/docs/install/docker">a</a></p>')
		})

		it('does nothing for a file outside the content folder', async () => {
			expect(await render('[a](docker.md)', '/elsewhere/x.md')).toBe(
				'<p><a href="docker.md">a</a></p>',
			)
		})
	})

	describe('external links', () => {
		it('adds noopener noreferrer to links to other sites only', async () => {
			expect(await render('[a](https://example.com/) [b](#top) [c](mailto:a@example.com)')).toBe(
				'<p><a href="https://example.com/" rel="noopener noreferrer">a</a> <a href="#top">b</a> <a href="mailto:a@example.com">c</a></p>',
			)
		})

		it('keeps the rel tokens a link already has', () => {
			const link = {
				type: 'element' as const,
				tagName: 'a',
				properties: { href: 'https://example.com/', rel: ['me', 'noopener'] },
				children: [],
			}

			rehypeExternalLinks()({ type: 'root', children: [link] })

			expect(link.properties.rel).toEqual(['me', 'noopener', 'noreferrer'])
		})
	})

	describe('callouts', () => {
		it('renders GitHub callouts with a title', async () => {
			expect(await render('> [!NOTE]\n> Back up first.')).toBe(
				'<div class="callout callout-note">\n<p class="callout-title">Note</p>\n<p>Back up first.</p>\n</div>',
			)
		})

		it('handles a marker alone on its line, any case, and other types', async () => {
			const html = await render('> [!warning]\n>\n> Careful.\n\n> [!TIP] Short.')

			expect(html).toContain('callout callout-warning')
			expect(html).toContain('<p class="callout-title">Warning</p>')
			expect(html).toContain('callout callout-tip')
			expect(html).toContain('<p>Short.</p>')
		})

		it('leaves a plain blockquote alone', async () => {
			expect(await render('> quoted')).toBe('<blockquote>\n<p>quoted</p>\n</blockquote>')
		})
	})

	describe('heading anchors', () => {
		it('adds GitHub-style ids and a link to each heading', async () => {
			expect(await render('## Create the first admin account')).toBe(
				'<h2 id="create-the-first-admin-account">Create the first admin account<a class="heading-anchor" href="#create-the-first-admin-account" aria-label="Link to Create the first admin account"></a></h2>',
			)
		})

		it('numbers duplicate headings like GitHub', async () => {
			const html = await render('## Setup\n\n## Setup')

			expect(html).toContain('id="setup"')
			expect(html).toContain('id="setup-1"')
		})
	})

	describe('heading ids', () => {
		it('match the ids the search index links to', async () => {
			const heading = '## The [`PORT`](environment-variables.md) *variable* and **more**'

			const html = await render(heading)
			const [indexed] = extractHeadings(heading)

			expect(indexed).toEqual({
				id: 'the-port-variable-and-more',
				text: 'The PORT variable and more',
			})
			expect(html).toContain(`<h2 id="${indexed.id}">`)
		})
	})

	describe('code highlighting', () => {
		it('marks keys, strings and comments with classes and no inline styles', async () => {
			const html = await codeToHtml('docker run # now\nA="b"', {
				lang: 'bash',
				...codeHighlighting.shikiConfig,
			})

			expect(html).not.toContain('style=')
			expect(html).toContain('<span class="t-k">docker</span>')
			expect(html).toContain('class="t-s"')
			expect(html).toContain('class="t-c"')
		})
	})
})

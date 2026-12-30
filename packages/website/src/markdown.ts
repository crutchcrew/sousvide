import GithubSlugger from 'github-slugger'
import type { Element, ElementContent, Root as HastRoot } from 'hast'
import type { Blockquote, Root as MdastRoot } from 'mdast'
import type { ShikiTransformer, ThemeRegistration } from 'shiki'
import { visit } from 'unist-util-visit'
import type { VFile } from 'vfile'

import { t } from './i18n'
import { DEFAULT_LOCALE, isLocale, type Locale } from './i18n/locales'
import { docsRoute, parseMarkdownLink, resolvePageSlug } from './routes'

/*
 * The Markdown pipeline both sites use. Astro 7 renders Markdown with Satteri by default; these are
 * remark and rehype plugins, so a site must select the unified processor
 * (`markdown.processor: unified({ remarkPlugins, rehypePlugins, shikiConfig })` from
 * `@astrojs/markdown-remark`).
 */

const PAGE_PATH = /\/content\/(?<locale>[^/]+)\/(?<slug>.+)\.md$/u

function pageLocale(file: VFile): Locale {
	const name = PAGE_PATH.exec(file.path)?.groups?.locale ?? DEFAULT_LOCALE

	return isLocale(name) ? name : DEFAULT_LOCALE
}

/*
 * Pages link to each other with relative `.md` links so the links work on GitHub. This turns them
 * into routes of the page's own locale, keeping the `#hash`. Other links stay as they are.
 * `linkLocale` leads every page to that locale's routes instead: an instance has only `/docs`.
 */
export function remarkRewriteLinks({ linkLocale }: { linkLocale?: Locale } = {}): (
	tree: MdastRoot,
	file: VFile,
) => void {
	return (tree, file) => {
		const match = PAGE_PATH.exec(file.path)
		const slug = match?.groups?.slug
		const localeName = match?.groups?.locale

		if (slug === undefined || localeName === undefined) {
			return
		}

		const locale = linkLocale ?? (isLocale(localeName) ? localeName : DEFAULT_LOCALE)

		visit(tree, ['link', 'definition'], (node) => {
			if (node.type !== 'link' && node.type !== 'definition') {
				return
			}

			const link = parseMarkdownLink(node.url)
			const target = link ? resolvePageSlug(slug, link.target) : undefined

			if (link && target !== undefined) {
				node.url = `${docsRoute(target, { locale })}${link.hash}`
			}
		})
	}
}

const EXTERNAL_URL = /^https?:\/\//iu

/*
 * Links to other sites open without handing them the page's address: `noopener noreferrer`, added
 * to whatever `rel` tokens a link already has. Relative, anchor and `mailto:` links stay as they are.
 */
export function rehypeExternalLinks(): (tree: HastRoot) => void {
	return (tree) => {
		visit(tree, 'element', (node: Element) => {
			const { href, rel = [] } = node.properties

			if (node.tagName !== 'a' || href === undefined || !EXTERNAL_URL.test(href)) {
				return
			}

			node.properties.rel = [...new Set([...rel, 'noopener', 'noreferrer'])]
		})
	}
}

const CALLOUT_TITLES = {
	note: 'Note',
	tip: 'Tip',
	important: 'Important',
	warning: 'Warning',
	caution: 'Caution',
} as const

type CalloutType = keyof typeof CALLOUT_TITLES

const CALLOUT_MARKER = /^\[!(?<type>note|tip|important|warning|caution)\][^\S\n]*\n?/iu

function calloutType(value: string): CalloutType | undefined {
	const type = value.toLowerCase()

	return Object.keys(CALLOUT_TITLES).find(
		(candidate): candidate is CalloutType => candidate === type,
	)
}

function titleParagraph(type: CalloutType): Blockquote['children'][number] {
	return {
		type: 'paragraph',
		data: { hName: 'p', hProperties: { className: ['callout-title'] } },
		children: [{ type: 'text', value: CALLOUT_TITLES[type] }],
	}
}

/*
 * GitHub's callout syntax (`> [!NOTE]`), so the pages read the same on GitHub and on the sites.
 * A blockquote that starts with a marker becomes `<div class="callout callout-note">` with a title.
 */
export function remarkCallouts(): (tree: MdastRoot) => void {
	return (tree) => {
		visit(tree, 'blockquote', (node) => {
			const first = node.children.at(0)

			if (first?.type !== 'paragraph') {
				return
			}

			const text = first.children.at(0)

			if (text?.type !== 'text') {
				return
			}

			const marker = CALLOUT_MARKER.exec(text.value)
			const type = calloutType(marker?.groups?.type ?? '')

			if (!marker || type === undefined) {
				return
			}

			text.value = text.value.slice(marker[0].length)

			if (text.value === '') {
				first.children.shift()
			}

			if (first.children.length === 0) {
				node.children.shift()
			}

			node.children.unshift(titleParagraph(type))

			node.data = {
				hName: 'div',
				hProperties: { className: ['callout', `callout-${type}`] },
			}
		})
	}
}

function textOf(node: ElementContent): string {
	if (node.type === 'text') {
		return node.value
	}

	return node.type === 'element' ? node.children.map((child) => textOf(child)).join('') : ''
}

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/*
 * Gives every heading an id, with the same slugs GitHub uses so `#hash` links agree, and appends a
 * link to it. A heading that already has an id (Astro adds them) keeps it.
 */
export function rehypeHeadingAnchors(): (tree: HastRoot, file: VFile) => void {
	return (tree, file) => {
		const locale = pageLocale(file)

		const slugger = new GithubSlugger()

		visit(tree, 'element', (node: Element) => {
			if (!HEADINGS.has(node.tagName)) {
				return
			}

			const existing = node.properties.id ?? ''
			const id = existing === '' ? slugger.slug(textOf(node)) : existing

			node.properties.id = id

			node.children.push({
				type: 'element',
				tagName: 'a',
				properties: {
					className: ['heading-anchor'],
					href: `#${id}`,
					ariaLabel: t(locale, 'docs.linkToHeading', { heading: textOf(node) }),
				},
				/* No text, so heading text collectors (the table of contents) don't read a stray `#`; CSS draws it. */
				children: [],
			})
		})
	}
}

/*
 * Code is highlighted in one monochrome pass: keys and commands are bold, strings are muted and
 * comments are muted italic. The sites style the classes below with theme roles (no hues, so
 * the code reads in light, dark and both styles), and no token carries an inline style, which
 * the app's CSP forbids.
 */
export const CODE_TOKEN_CLASSES = { key: 't-k', string: 't-s', comment: 't-c' } as const

const TOKEN_COLORS = [
	['#000001', CODE_TOKEN_CLASSES.key],
	['#000002', CODE_TOKEN_CLASSES.string],
	['#000003', CODE_TOKEN_CLASSES.comment],
] as const

/* The theme assigns one placeholder colour per class; the transformer swaps each for its class. */
function tokenClass(color: string | undefined): string | undefined {
	const entry = TOKEN_COLORS.find(([placeholder]) => placeholder === color?.toLowerCase())

	return entry?.[1]
}

const MONOCHROME_THEME = {
	name: 'sousvide-monochrome',
	type: 'light',
	fg: '#000000',
	bg: '#ffffff',
	settings: [
		{ settings: { foreground: '#000000', background: '#ffffff' } },
		{
			scope: [
				'entity.name.function',
				'entity.name.command',
				'entity.name.tag',
				'entity.name.section',
				'variable.key',
				'support.type.property-name',
				'keyword.directive',
				'keyword.other.definition',
				'storage.type',
				'storage.modifier',
			],
			settings: { foreground: '#000001' },
		},
		{ scope: ['string.quoted'], settings: { foreground: '#000002' } },
		{ scope: ['comment'], settings: { foreground: '#000003' } },
	],
} satisfies ThemeRegistration

const monochromeClasses: ShikiTransformer = {
	name: 'sousvide:monochrome-classes',
	pre(node) {
		delete node.properties.style

		// The fence's `title="…"` names the file in the code block's caption.
		// oxlint-disable-next-line eslint/no-underscore-dangle -- Shiki names the raw meta string `__raw`.
		const title = /title="(?<title>[^"]+)"/u.exec(this.options.meta?.__raw ?? '')?.groups?.title

		if (title !== undefined) {
			node.properties['data-title'] = title
		}
	},
	// oxlint-disable-next-line eslint/max-params -- Shiki fixes the hook's signature.
	span(node, _line, _column, _lineElement, token) {
		delete node.properties.style

		const className = tokenClass(token.color)

		if (className !== undefined) {
			node.properties.class = className
		}
	},
}

export const codeHighlighting = {
	/* Shiki bundles no Caddyfile grammar; without the alias it logs a warning for every block. */
	shikiConfig: {
		theme: MONOCHROME_THEME,
		langAlias: { caddyfile: 'plaintext' },
		transformers: [monochromeClasses],
	},
}

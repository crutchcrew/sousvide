import type { Element, ElementContent, Root as HastRoot, Properties } from 'hast'
import { CONTINUE, SKIP, visit } from 'unist-util-visit'
import type { VFile } from 'vfile'

import { t } from './i18n'
import { DEFAULT_LOCALE, isLocale, type Locale } from './i18n/locales'

/*
 * Wraps what the Markdown pipeline renders so the prose styles can reach it: code blocks become a
 * `figure.code` with a caption (file or terminal icon, title, copy button) and tables get a
 * scrolling frame. The copy button carries `data-copy`; `components/docs-copy.ts` makes it work.
 */

const PAGE_LOCALE = /\/content\/(?<locale>[^/]+)\//u

function localeOf(file: VFile): Locale {
	const name = PAGE_LOCALE.exec(file.path)?.groups?.locale ?? DEFAULT_LOCALE

	return isLocale(name) ? name : DEFAULT_LOCALE
}

const SHELL = new Set(['sh', 'shell', 'bash', 'zsh', 'console', 'shellscript'])

/* Languages whose name is not what a reader calls the file; the rest show their own name. */
const LANGUAGE_TITLES = new Map([
	['dotenv', '.env'],
	['yaml', 'YAML'],
	['ini', 'INI'],
	['nginx', 'nginx'],
	['caddyfile', 'Caddyfile'],
	['json', 'JSON'],
	['toml', 'TOML'],
	['ts', 'TypeScript'],
	['js', 'JavaScript'],
])

const PLAIN = new Set(['text', 'txt', 'plain', 'plaintext'])

const ICONS = {
	terminal: ['M12 19h8', 'M4 17l6-6-6-6'],
	file: [
		'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z',
		'M14 2v4a2 2 0 0 0 2 2h4',
		'M10 9H8',
		'M16 13H8',
		'M16 17H8',
	],
	copy: ['M8 8h12v12H8z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
	check: ['M20 6 9 17l-5-5'],
} as const

function icon(name: keyof typeof ICONS, className: string): Element {
	return {
		type: 'element',
		tagName: 'svg',
		properties: {
			className: [className],
			viewBox: '0 0 24 24',
			ariaHidden: 'true',
			fill: 'none',
			stroke: 'currentColor',
			strokeWidth: '1.75',
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
		},
		children: ICONS[name].map((d) => ({
			type: 'element',
			tagName: 'path',
			properties: { d },
			children: [],
		})),
	}
}

function element(
	tagName: string,
	properties: Element['properties'],
	children: ElementContent[] = [],
): Element {
	return { type: 'element', tagName, properties, children }
}

function isPre(node: Element): boolean {
	return node.tagName === 'pre'
}

// An attribute's value as text: a list joins with commas, as String() would, and a missing one is empty
function propertyText(value: Properties[string]): string {
	return Array.isArray(value) ? value.join(',') : `${value ?? ''}`
}

function headingOf(
	pre: Element,
	locale: Locale,
): { title: string; icon: 'terminal' | 'file' } | undefined {
	const language = propertyText(pre.properties.dataLanguage)
	const given = propertyText(pre.properties.dataTitle)

	if (given !== '') {
		return { title: given, icon: SHELL.has(language) ? 'terminal' : 'file' }
	}

	if (SHELL.has(language)) {
		return { title: t(locale, 'docs.terminal'), icon: 'terminal' }
	}

	if (language === '' || PLAIN.has(language)) {
		return undefined
	}

	return { title: LANGUAGE_TITLES.get(language) ?? language, icon: 'file' }
}

function copyButton(title: string, locale: Locale): Element {
	return element(
		'button',
		{
			type: 'button',
			className: ['code-copy'],
			dataCopy: '',
			ariaLabel: t(locale, 'docs.copyCode', { title }),
			dataCopiedMessage: t(locale, 'docs.copiedToClipboard'),
		},
		[icon('copy', 'code-copy-icon'), icon('check', 'code-copied-icon')],
	)
}

function codeFigure(pre: Element, locale: Locale): Element {
	const heading = headingOf(pre, locale)

	if (!heading) {
		return element('figure', { className: ['code', 'code-bare'] }, [
			copyButton(t(locale, 'docs.code'), locale),
			pre,
		])
	}

	return element('figure', { className: ['code'] }, [
		element('figcaption', { className: ['code-head'] }, [
			icon(heading.icon, 'code-icon'),
			element('span', { className: ['code-title'] }, [{ type: 'text', value: heading.title }]),
			copyButton(heading.title, locale),
		]),
		pre,
	])
}

/* Runs after Shiki, so `pre` carries `data-language` (and `data-title` from the fence's `title="…"`). */
export function rehypeCodeBlocks(): (tree: HastRoot, file: VFile) => void {
	return (tree, file) => {
		const locale = localeOf(file)

		visit(tree, 'element', (node, index, parent) => {
			if (!isPre(node) || parent === undefined || index === undefined) {
				return CONTINUE
			}

			parent.children[index] = codeFigure(node, locale)

			return SKIP
		})
	}
}

function textContent(node: ElementContent): string {
	if (node.type === 'text') {
		return node.value
	}

	return node.type === 'element' ? node.children.map(textContent).join('') : ''
}

/* A table scrolls sideways inside its own frame instead of widening the page. */
export function rehypeTables(): (tree: HastRoot, file: VFile) => void {
	return (tree, file) => {
		const fallback = t(localeOf(file), 'docs.table')
		let heading: string | undefined

		visit(tree, 'element', (node, index, parent) => {
			if (/^h[2-6]$/u.test(node.tagName)) {
				heading = textContent(node).trim() || undefined

				return CONTINUE
			}

			if (node.tagName !== 'table' || index === undefined || !parent) {
				return CONTINUE
			}

			// Focusable and named after the section it sits in, so a keyboard can scroll a table wider than the page.
			parent.children[index] = element(
				'div',
				{ className: ['table-wrap'], tabIndex: 0, role: 'region', ariaLabel: heading ?? fallback },
				[node],
			)

			return SKIP
		})
	}
}

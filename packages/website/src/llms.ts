import { t } from './i18n'
import type { Locale } from './i18n/locales'
import { mapOutsideFences } from './page-text'
import { docsMarkdownRoute, docsRoute, parseMarkdownLink, resolvePageSlug } from './routes'
import { PAGE_SLUGS, SIDEBAR } from './sidebar'

export interface LlmsPage {
	slug: string
	title: string
	description: string
	/** Markdown without the frontmatter. */
	body: string
}

export interface LlmsOptions {
	/** Scheme and host that links point to: the website's or the instance's own origin. */
	origin: string
	/** The locale whose pages the links lead to: the language of the Markdown they sit in. English by default. */
	locale?: Locale
}

const SUMMARY =
	'sousvide is a self-hosted, multi-user YouTube front-end. Your server fetches YouTube metadata and relays video to the browser, and accounts, subscriptions and history live in one SQLite file.'

/** Pages that a reader or a model can skip when the context is short. */
const OPTIONAL_SLUGS: ReadonlySet<string> = new Set(['ai/skills', 'ai/llms-txt'])

function absolute(options: LlmsOptions, route: string): string {
	return `${options.origin.replace(/\/$/u, '')}${route}`
}

function pageUrl(slug: string, options: LlmsOptions): string {
	return absolute(options, docsRoute(slug, { locale: options.locale }))
}

function markdownUrl(slug: string, options: LlmsOptions): string {
	return absolute(options, docsMarkdownRoute(slug, { locale: options.locale }))
}

function byPage(pages: readonly LlmsPage[]): Map<string, LlmsPage> {
	return new Map(pages.map((page) => [page.slug, page]))
}

function pageOrFail(pages: Map<string, LlmsPage>, slug: string): LlmsPage {
	const page = pages.get(slug)

	if (!page) {
		throw new Error(`The sidebar lists ${slug}, but there is no such page`)
	}

	return page
}

/* Relative `.md` links become absolute links to the page's Markdown, so they work away from the site. */
function absoluteLinks(page: LlmsPage, options: LlmsOptions): string {
	return mapOutsideFences(page.body, (line) =>
		line.replaceAll(/\]\((?<href>[^)\s]+)\)/gu, (whole, href: string) => {
			const link = parseMarkdownLink(href)
			const target = link ? resolvePageSlug(page.slug, link.target) : undefined

			return link && target !== undefined ? `](${markdownUrl(target, options)}${link.hash})` : whole
		}),
	)
}

function entry(page: LlmsPage, options: LlmsOptions): string {
	return `- [${page.title}](${markdownUrl(page.slug, options)}): ${page.description}`
}

/** `llms.txt` as the llmstxt.org convention describes: title, summary, then link lists per section. */
export function buildLlmsTxt(pages: readonly LlmsPage[], options: LlmsOptions): string {
	const known = byPage(pages)
	const sections: string[] = []

	for (const section of SIDEBAR) {
		const slugs = section.pages.filter((slug) => !OPTIONAL_SLUGS.has(slug))

		if (slugs.length > 0) {
			sections.push(
				`## ${t('en', section.label)}\n\n${slugs.map((slug) => entry(pageOrFail(known, slug), options)).join('\n')}`,
			)
		}
	}

	const optional = PAGE_SLUGS.filter((slug) => OPTIONAL_SLUGS.has(slug))
	sections.push(
		`## Optional\n\n${optional.map((slug) => entry(pageOrFail(known, slug), options)).join('\n')}`,
	)

	return `# sousvide\n\n> ${SUMMARY}\n\n${sections.join('\n\n')}\n`
}

/** One page as Markdown: its title and description, then the body with absolute links. */
export function buildPageMarkdown(page: LlmsPage, options: LlmsOptions): string {
	return `# ${page.title}\n\n> ${page.description}\n\n${absoluteLinks(page, options).trim()}\n`
}

/** Every page in sidebar order, each introduced by its title and source URL. */
export function buildLlmsFullTxt(pages: readonly LlmsPage[], options: LlmsOptions): string {
	const known = byPage(pages)

	const documents = PAGE_SLUGS.map((slug) => {
		const page = pageOrFail(known, slug)

		return `# ${page.title}\n\nSource: ${pageUrl(slug, options)}\n\n> ${page.description}\n\n${absoluteLinks(page, options).trim()}`
	})

	return `${documents.join('\n\n')}\n`
}

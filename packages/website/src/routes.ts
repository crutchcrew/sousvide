import { DEFAULT_LOCALE, type Locale } from './i18n/locales'

export interface RouteOptions {
	/*
	 * The docs live under `/docs`, and on the website a translated locale under `/<locale>/docs`. An instance
	 * serves every language at `/docs`, so it leaves this out.
	 */
	locale?: Locale
}

/** The route of a docs page. `index` is the docs root. */
export function docsRoute(slug: string, { locale = DEFAULT_LOCALE }: RouteOptions = {}): string {
	const root = locale === DEFAULT_LOCALE ? '/docs' : `/${locale}/docs`

	return slug === 'index' ? root : `${root}/${slug}`
}

/** The route that serves a page's Markdown source. */
export function docsMarkdownRoute(slug: string, options: RouteOptions = {}): string {
	return slug === 'index'
		? `${docsRoute(slug, options)}/index.md`
		: `${docsRoute(slug, options)}.md`
}

/** Resolves a relative `.md` link target against the page that contains it. Returns undefined when it escapes the content root. */
export function resolvePageSlug(fromSlug: string, target: string): string | undefined {
	const segments = fromSlug.split('/').slice(0, -1)

	for (const part of target.replace(/\.md$/u, '').split('/')) {
		if (part === '..') {
			if (segments.length === 0) {
				return undefined
			}

			segments.pop()
		} else if (part !== '.' && part !== '') {
			segments.push(part)
		}
	}

	return segments.join('/')
}

const RELATIVE_MARKDOWN_LINK =
	/^(?<target>(?![a-z][a-z0-9+.-]*:|\/|#)[^#?]+\.md)(?<hash>(?:#.*)?)$/iu

/** Splits an href into its relative `.md` target and hash, or undefined for any other link. */
export function parseMarkdownLink(href: string): { target: string; hash: string } | undefined {
	const match = RELATIVE_MARKDOWN_LINK.exec(href)

	return match?.groups ? { target: match.groups.target, hash: match.groups.hash } : undefined
}

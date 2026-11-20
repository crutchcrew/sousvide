import { file, Glob, YAML } from 'bun'

import { frontmatterSchema, type Frontmatter } from './schema'

const CONTENT_DIRECTORY = new URL('../content/', import.meta.url).pathname

export interface Page {
	locale: string
	slug: string
	frontmatter: Frontmatter
	/** Markdown after the frontmatter. */
	body: string
}

const FRONTMATTER = /^---\n(?<yaml>[\s\S]*?)\n---\n(?<body>[\s\S]*)$/u

/** Splits a page file into validated frontmatter and its Markdown body. */
export function parsePage(source: string, locale: string, slug: string): Page {
	const match = FRONTMATTER.exec(source)

	if (!match?.groups) {
		throw new Error(`${locale}/${slug}.md has no frontmatter`)
	}

	return {
		locale,
		slug,
		frontmatter: frontmatterSchema.parse(YAML.parse(match.groups.yaml)),
		body: match.groups.body,
	}
}

/** Reads every page of a locale from disk. Server-side only (Bun). */
export async function readPages(locale = 'en'): Promise<Page[]> {
	const directory = `${CONTENT_DIRECTORY}${locale}/`
	const paths = [...new Glob('**/*.md').scanSync({ cwd: directory })].toSorted()
	const pages: Page[] = []

	for (const path of paths) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Reading a few dozen small files; order keeps errors deterministic.
		const source = await file(`${directory}${path}`).text()
		pages.push(parsePage(source, locale, path.replace(/\.md$/u, '')))
	}

	return pages
}

import GithubSlugger from 'github-slugger'

const FENCE = /^(?<fence>`{3,}|~{3,})/u

/** Applies `transform` to the lines outside fenced code blocks and keeps the fenced ones as they are. */
export function mapOutsideFences(body: string, transform: (line: string) => string): string {
	let fence: string | null = null

	return body
		.split('\n')
		.map((line) => {
			const marker = FENCE.exec(line.trimStart())?.groups?.fence

			if (fence === null && marker !== undefined) {
				fence = marker

				return line
			}

			if (fence !== null) {
				if (marker?.startsWith(fence) === true) {
					fence = null
				}

				return line
			}

			return transform(line)
		})
		.join('\n')
}

/** Plain text of a Markdown line: links keep their text, and inline syntax disappears. */
export function stripInline(text: string): string {
	return text
		.replaceAll(/!\[(?<alt>[^\]]*)\]\([^)]*\)/gu, '$<alt>')
		.replaceAll(/\[(?<label>[^\]]+)\]\([^)]*\)/gu, '$<label>')
		.replaceAll(/<[^>]+>/gu, '')
		.replaceAll(/[`*_~]/gu, '')
}

/** An ATX heading line: closing `#`s are not part of the text. */
export const HEADING = /^#{1,6}[^\S\n]+(?<text>.+?)[^\S\n]*#*$/u

export interface PageHeading {
	id: string
	text: string
}

/** The headings below the title, with the ids GitHub (and the rendered page) gives them. */
export function extractHeadings(body: string): PageHeading[] {
	const slugger = new GithubSlugger()
	const headings: PageHeading[] = []

	mapOutsideFences(body, (line) => {
		const markdown = HEADING.exec(line)?.groups?.text

		if (markdown !== undefined) {
			const text = stripInline(markdown)

			headings.push({ id: slugger.slug(text), text })
		}

		return line
	})

	return headings
}

/** The page as one line of searchable text: no Markdown syntax, whitespace collapsed. */
export function plainText(body: string): string {
	const lines = mapOutsideFences(body, (line) =>
		stripInline(line.replace(/^(?:#{1,6}|>|[-*+]|\d+\.)[^\S\n]+/u, '')),
	)

	return lines
		.split('\n')
		.filter((line) => !/^\s*(?:(?:`{3,}|~{3,})[\w-]*|\|?[\s:|-]+\|?)\s*$/u.test(line))
		.map((line) => line.replaceAll('|', ' '))
		.join(' ')
		.replaceAll(/\s+/gu, ' ')
		.trim()
}

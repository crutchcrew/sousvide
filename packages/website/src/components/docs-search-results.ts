import type { SearchEntry } from '../search'

/*
 * Ranks the search index for a query. Title and heading matches come first, then the description,
 * then the page text. Every word of the query has to appear in the field it matches.
 */

export interface Segment {
	text: string
	marked: boolean
}

export interface SearchResult {
	/** Unique within a result list, for `aria-activedescendant`. */
	id: string
	slug: string
	/** The heading to scroll to, for a result that is a heading rather than a page. */
	hash?: string
	section: string
	title: Segment[]
	/** The page title above a heading result, or the description/excerpt below a page result. */
	detail: Segment[]
	kind: 'page' | 'heading'
	score: number
}

const MAX_RESULTS = 24

const MAX_HEADINGS_PER_PAGE = 3

const EXCERPT_LENGTH = 120

function words(query: string): string[] {
	return query
		.toLowerCase()
		.split(/\s+/u)
		.filter((word) => word !== '')
}

function matchesAll(field: string, terms: readonly string[]): boolean {
	const lower = field.toLowerCase()

	return terms.every((term) => lower.includes(term))
}

/** Splits text into marked and plain runs for every occurrence of any term. */
export function highlight(text: string, terms: readonly string[]): Segment[] {
	if (terms.length === 0) {
		return [{ text, marked: false }]
	}

	const pattern = new RegExp(
		`(${terms.map((term) => term.replaceAll(/[.*+?^${'$'}{}()|[\]\\]/gu, String.raw`\$&`)).join('|')})`,
		'giu',
	)

	return text
		.split(pattern)
		.flatMap((part) =>
			part === '' ? [] : [{ text: part, marked: terms.includes(part.toLowerCase()) }],
		)
}

function excerpt(text: string, terms: readonly string[]): string {
	const lower = text.toLowerCase()

	const found = terms.flatMap((term) => (lower.includes(term) ? [lower.indexOf(term)] : []))

	const at = Math.min(...found)

	if (!Number.isFinite(at)) {
		return text.slice(0, EXCERPT_LENGTH)
	}

	const start = Math.max(0, at - 20)
	const end = Math.min(text.length, start + EXCERPT_LENGTH)

	return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

function plain(text: string): Segment[] {
	return [{ text, marked: false }]
}

function entryResults(entry: SearchEntry, terms: readonly string[]): SearchResult[] {
	const name = entry.label ?? entry.title
	const results: SearchResult[] = []
	const base = { slug: entry.slug, section: entry.section }

	if (matchesAll(entry.title, terms) || matchesAll(name, terms)) {
		results.push({
			...base,
			id: entry.slug,
			kind: 'page',
			score: 100,
			title: highlight(name, terms),
			detail: highlight(entry.description, terms),
		})
	} else if (matchesAll(entry.description, terms)) {
		results.push({
			...base,
			id: entry.slug,
			kind: 'page',
			score: 40,
			title: plain(name),
			detail: highlight(entry.description, terms),
		})
	} else if (matchesAll(entry.text, terms)) {
		results.push({
			...base,
			id: entry.slug,
			kind: 'page',
			score: 10,
			title: plain(name),
			detail: highlight(excerpt(entry.text, terms), terms),
		})
	}

	const headings = entry.headings
		.filter((heading) => matchesAll(heading.text, terms))
		.slice(0, MAX_HEADINGS_PER_PAGE)

	for (const heading of headings) {
		results.push({
			...base,
			id: `${entry.slug}#${heading.id}`,
			kind: 'heading',
			hash: heading.id,
			score: 80,
			title: highlight(heading.text, terms),
			detail: plain(name),
		})
	}

	return results
}

/** Results for a query, best first. An empty query has no results. */
export function searchIndex(index: readonly SearchEntry[], query: string): SearchResult[] {
	const terms = words(query)

	if (terms.length === 0) {
		return []
	}

	return index
		.flatMap((entry) => entryResults(entry, terms))
		.toSorted((a, b) => b.score - a.score)
		.slice(0, MAX_RESULTS)
}

export interface ResultGroup {
	section: string
	results: SearchResult[]
}

/* Sections keep the order of their best result, so the most relevant group is first. */
export function groupBySection(results: readonly SearchResult[]): ResultGroup[] {
	const groups = new Map<string, SearchResult[]>()

	for (const result of results) {
		groups.set(result.section, [...(groups.get(result.section) ?? []), result])
	}

	return [...groups].map(([section, grouped]) => ({ section, results: grouped }))
}

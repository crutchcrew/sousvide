/*
 * Splits the comparison page's Markdown into the parts the /compare page lays out on its own. Every
 * locale keeps the English structure: a preface, then four `##` sections (overview table, key
 * differences, why we built it, sources). Key differences opens with a short summary paragraph,
 * then seven `###` subsections: four differences, the trade-offs, what the table leaves out, and a
 * note on other clients. The page picks parts by position, so translated headings need no lookup.
 */

export interface Section {
	title: string
	body: string
}

export interface Lead {
	/** The bold lead of a list item, without its punctuation. */
	title: string
	/** The rest of the item, as Markdown. */
	body: string
}

export interface TableRow {
	label: string
	cells: string[]
}

export interface ComparePage {
	preface: string
	overview: Section
	/** `intro` is the optional summary between the `##` heading and its first `###` subsection. */
	differences: Section & { intro: string; parts: Section[] }
	why: Section & { intro: string; reasons: Lead[]; outro: string }
	sources: Section
	/** The overview table's header cells, the first one empty. */
	columns: string[]
	/** The overview table's rows: a row label and its cells, as Markdown. */
	rows: TableRow[]
}

export interface TradeOffs {
	intro: string
	items: Lead[]
}

interface Split {
	before: string
	parts: Section[]
}

function sections(markdown: string, level: '##' | '###'): Split {
	const matches = [...markdown.matchAll(new RegExp(`^${level} (.+)$`, 'gmu'))]
	const starts = matches.map((match) => match.index)

	const parts: Section[] = matches.map((match, index) => ({
		title: (match.at(1) ?? '').trim(),
		body: markdown
			.slice(match.index + match[0].length, starts.at(index + 1) ?? markdown.length)
			.trim(),
	}))

	return { before: markdown.slice(0, starts.at(0) ?? markdown.length).trim(), parts }
}

/** The section at `index`, or an error naming what is missing. */
export function part(parts: readonly Section[], index: number, what: string): Section {
	const found = parts.at(index)

	if (!found) {
		throw new Error(`The comparison is missing ${what}`)
	}

	return found
}

/* A list item's bold lead and the rest: `**Lead**: rest`, `**Lead.** rest`, `**Lead**：rest`. */
function lead(item: string): Lead {
	const match = /^\*\*(?<title>.+?)\*\*\s*[:：]?\s*(?<body>[\s\S]*)$/u.exec(item.trim())
	const title = (match?.groups?.title ?? item).trim().replace(/[.:。：]$/u, '')

	return { title, body: (match?.groups?.body ?? '').trim() }
}

/* The items of a Markdown list, split on its marker (`- ` or `1. `), continuation lines joined. */
function listItems(markdown: string, marker: RegExp): Lead[] {
	return markdown
		.split(marker)
		.slice(1)
		.map((item) => lead(item.replaceAll(/\n\s+/gu, ' ')))
}

function cells(row: string): string[] {
	return row
		.trim()
		.replace(/^\|/u, '')
		.replace(/\|$/u, '')
		.split(/(?<!\\)\|/u)
		.map((cell) => cell.trim())
}

export function parseCompare(markdown: string): ComparePage {
	const top = sections(markdown, '##')

	if (top.parts.length !== 4) {
		throw new Error(`The comparison needs four ## sections, found ${top.parts.length}`)
	}

	const overview = part(top.parts, 0, 'its overview')
	const differences = part(top.parts, 1, 'its key differences')
	const why = part(top.parts, 2, 'why we built it')
	const sources = part(top.parts, 3, 'its sources')

	const sub = sections(differences.body, '###')

	if (sub.parts.length !== 7) {
		throw new Error(`Key differences needs seven ### sections, found ${sub.parts.length}`)
	}

	const listStart = /^\d+\.\s/mu.exec(why.body)?.index ?? why.body.length
	const listAndOutro = why.body.slice(listStart)
	const outroStart = listAndOutro.search(/\n\n(?!\d+\.|\s)/u)

	const tableLines = overview.body.split('\n').filter((line) => line.trim().startsWith('|'))
	const [header = '', , ...body] = tableLines

	return {
		preface: top.before,
		overview,
		differences: { ...differences, intro: sub.before, parts: sub.parts },
		why: {
			...why,
			intro: why.body.slice(0, listStart).trim(),
			reasons: listItems(
				outroStart === -1 ? listAndOutro : listAndOutro.slice(0, outroStart),
				/^\d+\.\s+/mu,
			),
			outro: outroStart === -1 ? '' : listAndOutro.slice(outroStart).trim(),
		},
		sources,
		columns: cells(header),
		rows: body.map((row) => {
			const [label = '', ...rest] = cells(row)

			return { label: label.replaceAll('**', ''), cells: rest }
		}),
	}
}

/** The trade-offs subsection's items, each a bold lead and its text. */
export function tradeOffs(section: Section): TradeOffs {
	const first = /^- /mu.exec(section.body)?.index ?? section.body.length

	return {
		intro: section.body.slice(0, first).trim(),
		items: listItems(section.body.slice(first), /^- /mu),
	}
}

export interface Claim {
	/** The first sentence: the card's headline claim. */
	claim: string
	/** The rest of the text, as Markdown. */
	rest: string
}

/** Splits off the first sentence (`.`, `!`, `?` before a space, or a full-width `。！？`). */
export function splitClaim(markdown: string): Claim {
	const match = /^(?<claim>[\s\S]+?(?:[.!?](?=\s|$)|[。！？]))\s*(?<rest>[\s\S]*)$/u.exec(
		markdown.trim(),
	)

	return {
		claim: (match?.groups?.claim ?? markdown).trim(),
		rest: (match?.groups?.rest ?? '').trim(),
	}
}

/** A table cell that only says it could not be verified: the whole cell in emphasis. */
export function isUnverified(cell: string): boolean {
	return /^(?:_[^_]+_|\*[^*]+\*)$/u.test(cell.trim())
}

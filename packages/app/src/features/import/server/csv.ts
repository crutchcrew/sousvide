export class TakeoutFormatError extends Error {
	public override name = 'TakeoutFormatError'
}

/** Real Takeout files have a handful of columns; wider headers only multiply the work per row. */
const MAX_COLUMNS = 64

/**
 * Minimal RFC 4180 CSV parser: quoted fields, escaped quotes (`""`), and newlines inside quotes.
 * Returns rows of cells with a leading BOM and blank lines dropped.
 */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = []
	let row: string[] = []
	let cell = ''
	let quoted = false

	let content = text

	if (content.codePointAt(0) === 0xfe_ff) {
		content = content.slice(1)
	}

	for (let i = 0; i < content.length; i += 1) {
		const char = content[i]

		if (quoted) {
			if (char !== '"') {
				cell += char
			} else if (content[i + 1] === '"') {
				cell += '"'
				i += 1
			} else {
				quoted = false
			}
		} else if (char === '"') {
			quoted = true
		} else if (char === ',') {
			row.push(cell)
			cell = ''
		} else if (char === '\n' || char === '\r') {
			if (char === '\r' && content[i + 1] === '\n') {
				i += 1
			}

			row.push(cell)
			cell = ''

			if (row.length > 1 || row[0] !== '') {
				rows.push(row)
			}

			row = []
		} else {
			cell += char
		}
	}

	if (cell !== '' || row.length > 0) {
		row.push(cell)
		rows.push(row)
	}

	return rows
}

/** A CSV's lower-cased, trimmed header names and its rows keyed by them. */
export interface CsvTable {
	columns: string[]
	records: Record<string, string>[]
}

/**
 * Parses a CSV with a header row into objects keyed by lower-cased, trimmed header names. `columns`
 * is returned separately so callers can recognize a file by its header even when it has no rows.
 */
export function parseCsvTable(text: string): CsvTable {
	const [header, ...rows] = parseCsv(text)
	// oxlint-disable-next-line typescript/no-unnecessary-condition
	const names = header ?? []

	// Checked before any record is built: records cost rows × columns.
	if (names.length > MAX_COLUMNS) {
		throw new TakeoutFormatError(`Too many columns: expected at most ${MAX_COLUMNS}`)
	}

	const columns = names.map((name) => name.trim().toLowerCase())

	const records = rows.map((row) =>
		Object.fromEntries(columns.map((key, i) => [key, (row[i] ?? '').trim()])),
	)

	return { columns, records }
}

/**
 * The columns a file is read by. Takeout translates the header with the account's language, so a
 * file without the English one is read by position, once its first row shows it is that kind of file.
 */
export function columnsOf(
	{ columns, records }: CsvTable,
	english: readonly string[],
	isRow: (cells: readonly string[]) => boolean,
): readonly string[] | null {
	if (columns.includes(english[0])) {
		return english
	}

	const [first] = records

	// oxlint-disable-next-line typescript/no-unnecessary-condition -- a file can have a header and no rows
	return first !== undefined && isRow(columns.map((column) => first[column])) ? columns : null
}

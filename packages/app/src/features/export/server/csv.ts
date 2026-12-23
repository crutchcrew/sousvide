/** A cell quoted only when it has to be: some apps split a Takeout's CSV on every comma. */
function csvCell(text: string): string {
	return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** A line of an RFC 4180 CSV file, with the newline Google Takeout ends one with. */
export function csvLine(cells: string[]): string {
	return `${cells.map((cell) => csvCell(cell)).join(',')}\n`
}

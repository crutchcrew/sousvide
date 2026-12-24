/** Where a row is in its list, without any `translate` or slide. */
export interface RowBox {
	top: number
	height: number
}

export interface Placement {
	/** The top of the lifted row, kept between the ends of the list. */
	top: number
	/** The place among the other rows it would land at: the row above it is the one before that. */
	index: number
	/** How far each row moves to make room, by its place in the list; the lifted row's own is 0. */
	shifts: number[]
}

/** The height of a row and of the space between it and the next one, or the one above for the last. */
function roomOf(rows: RowBox[], from: number): number {
	const row = rows.at(from)
	const above = from > 0 ? rows.at(from - 1) : undefined
	const below = rows.at(from + 1)

	if (!row) {
		return 0
	}

	return below
		? below.top - row.top
		: row.top + row.height - (above ? above.top + above.height : row.top)
}

/** Finds the place of the row at `from` while the pointer holds its top at `pointed`. */
export function place(rows: RowBox[], from: number, pointed: number): Placement {
	const lifted = rows.at(from)
	const first = rows.at(0)
	const last = rows.at(-1)

	if (!lifted || !first || !last) {
		return { top: pointed, index: from, shifts: rows.map(() => 0) }
	}

	const room = roomOf(rows, from)
	// Past the end it would make the page longer, which would then scroll forever.
	const top = Math.max(first.top, Math.min(last.top + last.height - lifted.height, pointed))

	// The lifted row passes another at its middle, which is where it is without the lifted one in the list.
	const isPassed = rows.map(
		(row, at) => at !== from && row.top - (at > from ? room : 0) + row.height / 2 < top,
	)

	return {
		top,
		index: isPassed.filter(Boolean).length,
		shifts: isPassed.map((passed, at) => {
			if (at === from || passed === at < from) {
				return 0
			}

			return passed ? -room : room
		}),
	}
}

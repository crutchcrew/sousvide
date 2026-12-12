/* What the two stacks disagree on: one answer at a time, then the databases they leave behind. */
import { Database } from 'bun:sqlite'
import { join } from 'node:path'

import type { Answer } from './requests'
import type { Profile, Step } from './script'
import type { StackName } from './stacks'
import { byCodeUnits } from './text'

export interface Mismatch {
	profile: Profile
	step: string
	what: string
	/** What the TS stack answered or holds, as JSON. */
	ts: string
	/** What the engine stack answered or holds, as JSON. */
	engine: string
}

export interface Answers {
	profile: Profile
	step: Step
	ts: Answer
	engine: Answer
}

/** Status, headers and body must be equal; an Invidious body must satisfy its contract. */
export function compareAnswers({ profile, step, ts, engine }: Answers): Mismatch[] {
	const found: Mismatch[] = []

	function mismatch(what: string, left: string, right: string): void {
		found.push({ profile, step: step.name, what, ts: left, engine: right })
	}

	if (ts.status !== engine.status) {
		mismatch('status', String(ts.status), String(engine.status))
	}

	const tsHeaders = JSON.stringify(ts.headers)
	const engineHeaders = JSON.stringify(engine.headers)

	if (tsHeaders !== engineHeaders) {
		mismatch('headers', tsHeaders, engineHeaders)
	}

	if (ts.body !== engine.body) {
		mismatch('body', ts.body, engine.body)
	}

	const problem = step.contract?.(engine.body) ?? null

	if (problem !== null) {
		mismatch('contract', '', problem)
	}

	return found
}

type Cell = string | number | bigint | boolean | null | Uint8Array

function cellText(cell: Cell): string {
	if (cell instanceof Uint8Array) {
		return `<blob ${cell.toHex()}>`
	}

	return JSON.stringify(cell === null ? null : String(cell))
}

/** Every table's rows, normalised and sorted. */
function dump(path: string, normalise: (text: string) => string): Map<string, string[]> {
	const sqlite = new Database(path)
	const tables = new Map<string, string[]>()

	try {
		const names = sqlite
			.query<{ name: string }, []>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
			)
			.all()
			.map((row) => row.name)

		for (const name of names) {
			const rows = sqlite
				.query<Cell[], []>(`SELECT * FROM "${name}"`)
				.values()
				.map((row) => normalise(row.map((cell) => cellText(cell)).join(',')))

			tables.set(name, rows.toSorted(byCodeUnits))
		}
	} finally {
		sqlite.close()
	}

	return tables
}

/** Every table, row for row; a difference names up to five rows on each side. */
export function compareDatabases(
	profile: Profile,
	dirs: Record<StackName, string>,
	normalisers: Record<StackName, (text: string) => string>,
): Mismatch[] {
	const ts = dump(join(dirs.ts, 'sousvide.db'), normalisers.ts)
	const engine = dump(join(dirs.engine, 'sousvide.db'), normalisers.engine)
	const found: Mismatch[] = []

	for (const name of new Set([...ts.keys(), ...engine.keys()])) {
		const left = ts.get(name) ?? []
		const right = engine.get(name) ?? []

		if (left.length === right.length && left.every((row, index) => row === right[index])) {
			continue
		}

		const rightSet = new Set(right)
		const leftSet = new Set(left)

		found.push({
			profile,
			step: '(database)',
			what: `table ${name}: ${left.length} rows vs ${right.length}`,
			ts: JSON.stringify(left.filter((row) => !rightSet.has(row)).slice(0, 5)),
			engine: JSON.stringify(right.filter((row) => !leftSet.has(row)).slice(0, 5)),
		})
	}

	return found
}

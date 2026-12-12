/*
 * How the differential (./differential.ts) holds the two sides to one another: a parser's result or
 * failure as JSON, normalised the way both sides write it, and the first difference between them.
 */
import { NoTakeoutDataError } from '../../packages/app/src/features/import/server/format-errors'
import type { Json } from '../contract/lib/script'

/** A parser's failure as both sides report it: an import error's class and message, else `Error`. */
interface Failure {
	error: string
	message?: string
	fromTakeout?: boolean
}

/** The import errors reported by name; any other error is just `Error`. */
const IMPORT_ERRORS = new Set([
	'TakeoutFormatError',
	'UnrecognizedFormatError',
	'NoTakeoutDataError',
	'MissingNewPipeDatabaseError',
])

function failure(error: Error): Failure {
	const { name } = error.constructor

	if (!IMPORT_ERRORS.has(name)) {
		return { error: 'Error' }
	}

	return error instanceof NoTakeoutDataError
		? { error: name, message: error.message, fromTakeout: error.fromTakeout }
		: { error: name, message: error.message }
}

/** What a parser gives: its result, or its failure. */
export async function outcome<T>(run: () => T | Promise<T>): Promise<T | Failure> {
	try {
		return await run()
	} catch (error) {
		return error instanceof Error ? failure(error) : { error: 'Error' }
	}
}

/**
 * A `JSON.stringify` replacer that writes JSON as both sides do: non-finite numbers as their names,
 * `-0` as `0`, and a lone surrogate as U+FFFD (what SQLite stores for it from Bun, and what the
 * engine holds from the start).
 */
export function canonical(_key: string, item: Json | undefined): Json | undefined {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- A replacer sees every value of the result: its kind is its typeof
	if (typeof item === 'number') {
		return Number.isFinite(item) ? item + 0 : String(item)
	}

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- As above
	return typeof item === 'string' ? item.toWellFormed() : item
}

/** Reads back JSON text written with `canonical`. */
export function readCanonical(text: string): Json {
	const parsed: unknown = JSON.parse(text)

	// SAFETY: JSON.parse of a JSON text gives a JSON value.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	return parsed as Json
}

type Composite = Json[] | Record<string, Json>

function isComposite(value: Json | undefined): value is Composite {
	return value instanceof Object
}

function member(value: Composite, key: string): Json | undefined {
	return Array.isArray(value) ? value[Number(key)] : value[key]
}

function preview(value: Json | undefined): string {
	return value === undefined ? 'undefined' : JSON.stringify(value).slice(0, 200)
}

/** The first difference between two JSON values, as a path. */
export function difference(a: Json | undefined, b: Json | undefined, path = ''): string | null {
	if (Object.is(a, b)) {
		return null
	}

	if (!isComposite(a) || !isComposite(b)) {
		return `${path || '.'}: ts ${preview(a)} rust ${preview(b)}`
	}

	if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
		return `${path}: length ts ${a.length} rust ${b.length}`
	}

	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const found = difference(member(a, key), member(b, key), `${path}.${key}`)

		if (found !== null) {
			return found
		}
	}

	return null
}

/** A rank error fails the import with a 500 whatever it says, so only that one happened counts. */
export function failed(ranks: readonly Json[]): Json[] {
	return ranks.map((rank) => (isComposite(rank) && 'error' in rank ? { error: true } : rank))
}

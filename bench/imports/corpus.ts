/*
 * The differential's corpus (./differential.ts): the single-file and archive inputs, the dates
 * `Date.parse` must agree on, and seeded mutations of the inputs, all from one generator.
 */
import { random, strToU8 } from '../lib/imports-fixtures'
import { archives } from './archives'
import { type Case, inputs } from './inputs'

function dateCorpus(): string[] {
	return [
		'2024-03-01T12:00:00.000Z',
		'2024-03-01T12:00:00Z',
		'2024-03-01T12:00:00',
		'2024-03-01',
		'2024-03',
		'2024',
		'2024-03-01T12:00',
		'2024-03-01 12:00:00',
		'2024-03-01T12:00:00+05:30',
		'2024-03-01T12:00:00-0800',
		'2024-03-01T12:00:00.123456789Z',
		'2024-02-30',
		'2024-13-01',
		'2023-02-29T00:00:00Z',
		'+002024-03-01T00:00:00Z',
		'-000001-01-01T00:00:00Z',
		'+275760-09-13T00:00:00.000Z',
		'+275760-09-13T00:00:00.001Z',
		'-271821-04-20T00:00:00Z',
		'Tue, 01 Oct 2024 10:00:00 GMT',
		'Tue Oct 01 2024 10:00:00 GMT+0200 (CEST)',
		'October 1, 2024',
		'1 October 2024 10:00 PM',
		'10/01/2024',
		'12.05.2020',
		'10:00 2026-10-01',
		'2024/10/01 10:00',
		'Oct 1 2024 UTC',
		'Oct 1 2024 EST',
		'Oct 1 2024 PDT',
		'Oct 1 2024 Z',
		'Oct 1 2024 +01',
		'Oct 1, 2024 12:00 AM',
		'Oct 1, 2024 12:00 PM',
		'  2024-03-01  ',
		'\t2024-03-01T00:00:00Z',
		'2024-03-01T24:00:00Z',
		'2024-03-01T23:59:60Z',
		'T10:00',
		'1970',
		'0',
		'-1',
		'99',
		'100',
		'49-1-1',
		'50-1-1',
		'2024-3-1',
		'Thursday',
		'nope',
		'',
		'2024-03-01T12:00:00.Z',
		'2024-03-01T12:00:00,5Z',
		'２０２４-03-01',
		'2024‐03‐01',
		'Sat, 31 Dec 1969 23:59:59 GMT',
		'2024-03-01T12:00:00 Z',
		'2024-03-01 T12:00',
		'Mar 32 2024',
		'Feb 29 2023',
		'2024 Mar 1',
		'1 2 3',
		'1/2/3',
		'01-02-03',
		'2024-03-01T12:00:00+24:00',
		'2024-03-01T12:00:00+23:59',
		'Mon Jan 1 00:00:00 2024',
		'January 1st 2024',
		'1.2.2024 13:14:15',
		'2015-07-08T18:31:29.338Z',
		'2026-10-01T10:00:00+00:00',
		'2023-05-01T10:00:00+00:00 extra',
		// Local times in a DST gap (spring forward) and overlap (fall back), in the zones the
		// differential runs: US, EU, and Lord Howe's half-hour shift.
		'2026-03-08T02:30:00',
		'2026-03-08T02:00:00',
		'2026-03-08T02:59:59.999',
		'2026-03-08 02:30',
		'March 8, 2026 02:30',
		'2026-11-01T01:30:00',
		'Nov 1 2026 1:30 AM',
		'2026-03-29T01:30:00',
		'2026-03-29T02:30:00',
		'2026-10-25T01:30:00',
		'2026-10-25T02:30:00',
		'2026-10-04T02:15:00',
		'2026-04-05T01:45:00',
		'2026-04-05T01:30:00.250',
	]
}

/** The bytes the parsers read for an input. */
export function bytesOf(input: Uint8Array | string): Uint8Array {
	return input instanceof Uint8Array ? input : strToU8(input)
}

/** One of `items`, chosen by `next`. */
function pick<T>(next: () => number, items: readonly T[]): T {
	const item = items[Math.floor(next() * items.length)]

	if (item === undefined) {
		throw new Error('Nothing to pick from')
	}

	return item
}

/** Bytes a mutation likes to put in: JSON, CSV and XML punctuation, a BOM's bytes, and extremes. */
const INTERESTING = [
	0, 0x22, 0x2c, 0x0a, 0x5b, 0x5d, 0x7b, 0x7d, 0x3c, 0x3e, 0x26, 0x2f, 0xff, 0xef, 0xbb, 0xbf, 0x5c,
]

/** A seeded mutation: bytes replaced, inserted, removed, or the input cut short. */
function mutate(next: () => number, input: Uint8Array): Uint8Array {
	const bytes = [...input]
	const edits = 1 + Math.floor(next() * 4)

	for (let edit = 0; edit < edits; edit += 1) {
		const at = Math.floor(next() * (bytes.length + 1))
		const byte = next() < 0.6 ? pick(next, INTERESTING) : Math.floor(next() * 256)
		const roll = next()

		if (roll < 0.4) {
			bytes[Math.min(at, bytes.length - 1)] = byte
		} else if (roll < 0.7) {
			bytes.splice(at, 0, byte)
		} else if (roll < 0.9) {
			bytes.splice(at, 1)
		} else {
			bytes.length = at
		}
	}

	return new Uint8Array(bytes)
}

/** Inputs too big or too special to mutate. */
function isSeed([name]: Case): boolean {
	return (
		!name.endsWith('.dates') &&
		!name.includes('large') &&
		!name.includes('bomb') &&
		!name.includes('batch') &&
		!name.includes('too-big') &&
		!name.includes('newpipe-wal')
	)
}

/** The whole corpus: every input, the dates (one per line), then `mutants` mutations of the inputs. */
export async function corpus(mutants: number): Promise<Case[]> {
	const next = random(20_261_212)

	const cases: Case[] = [
		...inputs(next),
		['corpus.dates', dateCorpus().join('\n')],
		...(await archives(next)),
	]

	const seeds = cases.filter((item) => isSeed(item))

	for (let index = 0; index < mutants; index += 1) {
		const [name, bytes] = pick(next, seeds)
		cases.push([`mutant-${index}-${name}`, mutate(next, bytesOf(bytes))])
	}

	return cases
}

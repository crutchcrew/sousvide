/*
 * `playlist-ranks.json`: playlist order keys made by the app's own `server/playlist-rank.ts` (and
 * the `fractional-indexing` it wraps), for `engine/src/api/areas/library/rank.rs`. Run it from the
 * repository root after changing either side:
 *
 *   bun engine/tests/fixtures/playlist-ranks.ts
 *
 * The cases replay what playlists do to their keys: thousands of inserts at the top, at the bottom
 * and between neighbours (so heads move past `a`, `Z` and beyond and fractions grow long), every
 * pair of a sample of those keys in both orders, `rankSequence` at many lengths, and keys the
 * library refuses. A seeded generator keeps the file the same from run to run.
 */
import { spawnSync, write } from 'bun'
import { join } from 'node:path'

import { generateNKeysBetween } from '../../../packages/app/node_modules/fractional-indexing'
import { rankBetween, rankSequence } from '../../../packages/app/src/server/playlist-rank'

interface Case {
	op: 'between' | 'top' | 'sequence' | 'keys'
	a: string | null
	b: string | null
	n: number | null
	/** The keys the TS made; null where it threw. */
	out: string[] | null
}

/**
 * Park–Miller: a small seeded generator, so every run writes the same cases. Every product stays
 * below 2^53, so the arithmetic is exact.
 */
function seeded(seed: number): () => number {
	let state = seed % 2_147_483_647

	return () => {
		state = (state * 48_271) % 2_147_483_647

		return state / 2_147_483_647
	}
}

const random = seeded(20_261_212)

function pick<T>(list: readonly T[]): T {
	const item = list[Math.floor(random() * list.length)]

	if (item === undefined) {
		throw new Error('pick from an empty list')
	}

	return item
}

function attempt(make: () => string[]): string[] | null {
	try {
		return make()
	} catch {
		return null
	}
}

/** A playlist's keys after `operations` random inserts, in order. */
function playlist(operations: number, weights: [top: number, bottom: number]): string[] {
	const keys: string[] = []

	for (let index = 0; index < operations; index += 1) {
		const roll = random()

		if (keys.length === 0 || roll < weights[0]) {
			keys.unshift(rankBetween(null, keys[0] ?? null))
		} else if (roll < weights[0] + weights[1]) {
			keys.push(rankBetween(keys.at(-1) ?? null, null))
		} else {
			const at = Math.floor(random() * (keys.length - 1))
			keys.splice(at + 1, 0, rankBetween(keys[at] ?? null, keys[at + 1] ?? null))
		}
	}

	return keys
}

const pool = [
	...playlist(1500, [0.9, 0.05]),
	...playlist(1500, [0.05, 0.9]),
	...playlist(600, [0.1, 0.1]),
	// The extremes of the integer part: the smallest and largest heads, all digits at an end
	`A${'0'.repeat(25)}1`,
	`A${'0'.repeat(25)}1V`,
	`B${'0'.repeat(25)}`,
	`B${'z'.repeat(25)}`,
	'Zz',
	'Zy',
	'a0',
	'a0V',
	'az',
	'b00',
	'bzz',
	`y${'z'.repeat(25)}`,
	`z${'z'.repeat(26)}`,
	`z${'z'.repeat(26)}V`,
	`z${'0'.repeat(26)}`,
]

/** Keys the library refuses: a bad head, too short, a trailing zero, the smallest integer. */
const invalid = ['', 'a', 'a00', 'a10', '!0', '0a', `A${'0'.repeat(26)}`, 'b0', 'Z']

const cases: Case[] = []

for (const n of [0, 1, 2, 3, 5, 10, 26, 27, 61, 62, 63, 100, 500, 3844]) {
	cases.push({ op: 'sequence', a: null, b: null, n, out: attempt(() => rankSequence(n)) })
}

for (const b of [...pool.filter((_, index) => index % 7 === 0), ...invalid]) {
	cases.push({ op: 'top', a: null, b, n: null, out: attempt(() => [rankBetween(null, b)]) })
}

for (const a of [...pool.filter((_, index) => index % 7 === 3), ...invalid]) {
	cases.push({ op: 'between', a, b: null, n: null, out: attempt(() => [rankBetween(a, null)]) })
}

for (let index = 0; index < 1500; index += 1) {
	const a = pick(pool)
	const b = random() < 0.03 ? pick(invalid) : pick(pool)

	cases.push({ op: 'between', a, b, n: null, out: attempt(() => [rankBetween(a, b)]) })
}

for (let index = 0; index < 1200; index += 1) {
	const sorted = playlist(30, [0.3, 0.3])
	const at = Math.floor(random() * (sorted.length - 1))
	const above = sorted[at] ?? null
	const below = sorted[at + 1] ?? null

	cases.push({
		op: 'between',
		a: above,
		b: below,
		n: null,
		out: attempt(() => [rankBetween(above, below)]),
	})
}

for (let index = 0; index < 300; index += 1) {
	const a = random() < 0.2 ? null : pick(pool)
	const b = random() < 0.2 ? null : pick(pool)
	const n = Math.floor(random() * 20)

	cases.push({ op: 'keys', a, b, n, out: attempt(() => generateNKeysBetween(a, b, n)) })
}

const out = join(import.meta.dir, 'playlist-ranks.json')

await write(out, JSON.stringify(cases))

const formatted = spawnSync(['bun', '--bun', 'vp', 'fmt', out], {
	cwd: join(import.meta.dir, '../../..'),
	stdout: 'inherit',
	stderr: 'inherit',
})

if (!formatted.success) {
	throw new Error('Formatting the fixture failed')
}

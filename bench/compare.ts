/*
 * Compares two result files as a markdown table: `bun bench/compare.ts <a.json> <b.json>`.
 * See `lib/compare.ts` for how to read it.
 */
import { argv } from 'bun'

import { compareResults } from './lib/compare'
import { readOwnJson } from './lib/json'
import { log } from './lib/log'
import type { BenchResult } from './lib/result'

const [first = '', second = ''] = argv.slice(2)

if (first === '' || second === '') {
	throw new Error('Usage: bun bench/compare.ts <a.json> <b.json>')
}

const [a, b] = await Promise.all([
	readOwnJson<BenchResult>(first),
	readOwnJson<BenchResult>(second),
])

log(compareResults(a, b))

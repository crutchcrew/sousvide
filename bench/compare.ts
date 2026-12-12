/*
 * Compares two result files as a markdown table: `bun bench/compare.ts <a.json> <b.json>`.
 * Each cell is the median over runs, with the min–max range. Δ is (b − a) / a. A ✅ or ❌ marks a
 * change whose min–max ranges don't overlap; `~` means the ranges overlap, so the difference is
 * within run-to-run noise.
 */
import { argv } from 'bun'

import { readOwnJson } from './lib/json'
import { log } from './lib/log'
import type { BenchResult } from './lib/result'
import type { Spread } from './lib/stats'

interface Metric {
	key: string
	label: string
	/** Whether a smaller value is better. */
	lower: boolean
	/** Shown only for cases where it means something. */
	when?: (name: string) => boolean
}

function media(name: string): boolean {
	return name.startsWith('media/')
}

const METRICS: Metric[] = [
	{ key: 'latencyP50', label: 'p50 ms', lower: true },
	{ key: 'latencyP90', label: 'p90 ms', lower: true },
	{ key: 'latencyP99', label: 'p99 ms', lower: true },
	{ key: 'rps', label: 'req/s', lower: false },
	{
		key: 'mibPerSec',
		label: 'MiB/s',
		lower: false,
		when: (name) => media(name) || name === 'images/vi',
	},
	{ key: 'ttfbP50', label: 'TTFB p50 ms', lower: true, when: media },
	{ key: 'ttfbP99', label: 'TTFB p99 ms', lower: true, when: media },
	{ key: 'serverRssPeakMiB', label: 'RSS peak MiB', lower: true },
	{ key: 'serverCpuMsPerRequest', label: 'CPU ms/req', lower: true },
	{ key: 'errors', label: 'errors', lower: true },
	{ key: 'non2xx', label: 'non-2xx', lower: true },
	{ key: 'extra.duringP99', label: 'p99 during jobs ms', lower: true },
	{ key: 'extra.duringMax', label: 'max during jobs ms', lower: true },
	{ key: 'extra.outsideP99', label: 'p99 outside jobs ms', lower: true },
	{ key: 'extra.cachePruneMs', label: 'cache-prune ms', lower: true },
	{ key: 'extra.dbMaintenanceMs', label: 'db-maintenance ms', lower: true },
]

function format(value: number): string {
	if (!Number.isFinite(value)) {
		return '–'
	}

	if (Math.abs(value) >= 100) {
		return value.toFixed(0)
	}

	return value.toFixed(Math.abs(value) >= 10 ? 1 : 2)
}

function cell(spread: Spread): string {
	return spread.min === spread.max
		? format(spread.median)
		: `${format(spread.median)} (${format(spread.min)}–${format(spread.max)})`
}

function delta(a: Spread, b: Spread, lower: boolean): string {
	if (a.median === 0 && b.median === 0) {
		return '0'
	}

	const change =
		a.median === 0 ? Number.POSITIVE_INFINITY : ((b.median - a.median) / Math.abs(a.median)) * 100

	const text = Number.isFinite(change) ? `${change > 0 ? '+' : ''}${change.toFixed(1)}%` : 'new'
	const overlap = a.min <= b.max && b.min <= a.max

	if (overlap) {
		return `${text} ~`
	}

	return `${text} ${b.median < a.median === lower ? '✅' : '❌'}`
}

const [first = '', second = ''] = argv.slice(2)

if (first === '' || second === '') {
	throw new Error('Usage: bun bench/compare.ts <a.json> <b.json>')
}

const [a, b] = await Promise.all([
	readOwnJson<BenchResult>(first),
	readOwnJson<BenchResult>(second),
])

const lines: string[] = [
	`## ${a.label} (${a.stack}) → ${b.label} (${b.stack})`,
	'',
	`- a: ${a.git.sha.slice(0, 10)}${a.git.dirty ? '+dirty' : ''} on ${a.git.branch}, ${a.createdAt}, ${a.machine.cpu}, load ${a.machine.loadAverage.join(' ')}`,
	`- b: ${b.git.sha.slice(0, 10)}${b.git.dirty ? '+dirty' : ''} on ${b.git.branch}, ${b.createdAt}, ${b.machine.cpu}, load ${b.machine.loadAverage.join(' ')}`,
	'- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.',
	'',
	'| case | metric | a | b | Δ |',
	'| --- | --- | ---: | ---: | ---: |',
]

for (const [name, left] of Object.entries(a.cases)) {
	const right = b.cases[name]

	if (left === undefined) {
		continue
	}

	if (right === undefined) {
		lines.push(`| ${name} | (only in a) | | | |`)
		continue
	}

	for (const metric of METRICS) {
		const x = left.summary[metric.key]
		const y = right.summary[metric.key]

		if (x === undefined || y === undefined || (metric.when !== undefined && !metric.when(name))) {
			continue
		}

		if ((metric.key === 'errors' || metric.key === 'non2xx') && x.max === 0 && y.max === 0) {
			continue
		}

		lines.push(
			`| ${name} | ${metric.label} | ${cell(x)} | ${cell(y)} | ${delta(x, y, metric.lower)} |`,
		)
	}
}

for (const name of Object.keys(b.cases).filter((key) => !(key in a.cases))) {
	lines.push(`| ${name} | (only in b) | | | |`)
}

log(lines.join('\n'))

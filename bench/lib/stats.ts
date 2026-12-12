/* Turning raw load samples into window metrics, and windows into a per-case summary. */
import type { LoadResult } from './load'
import type { TreeUsage } from './process-stats'

const MIB = 1024 * 1024

/** Nearest-rank percentile of an ascending array; NaN when empty. */
export function percentile(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) {
		return Number.NaN
	}

	return (
		sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ??
		Number.NaN
	)
}

export function round(value: number, digits = 2): number {
	const scale = 10 ** digits

	return Math.round(value * scale) / scale
}

/** Named numbers: a case's extra metrics, a status histogram. */
export type Numbers = Record<string, number>

/** One measured window. Latencies in ms, sizes in MiB, CPU in seconds and percent of one core. */
export interface WindowMetrics {
	requests: number
	rps: number
	errors: number
	/** Responses with a status outside 200–299 (`statusCounts` has the detail). */
	non2xx: number
	statusCounts: Numbers
	latencyP50: number
	latencyP90: number
	latencyP99: number
	latencyMax: number
	latencyMean: number
	ttfbP50: number
	ttfbP99: number
	mibPerSec: number
	serverRssPeakMiB: number
	serverCpuSec: number
	serverCpuPct: number
	/** Server CPU time per completed request. */
	serverCpuMsPerRequest: number
	mockCpuPct: number
	clientCpuPct: number
	/** Scenario-specific extras (job durations, latency split by phase). */
	extra: Numbers
}

export function windowMetrics(
	load: LoadResult,
	{ server, mockCpuMs }: { server: TreeUsage; mockCpuMs: number },
	extra: Numbers = {},
): WindowMetrics {
	const latencies = load.latencies.toSorted((first, second) => first - second)
	const ttfbs = load.ttfbs.toSorted((first, second) => first - second)
	const seconds = load.wallMs / 1000
	const statusCounts: Numbers = {}

	for (const status of load.statuses) {
		statusCounts[status] = (statusCounts[status] ?? 0) + 1
	}

	const bytes = load.bytes.reduce((total, value) => total + value, 0)
	const mean = latencies.reduce((total, value) => total + value, 0) / Math.max(1, latencies.length)

	return {
		requests: latencies.length,
		rps: round(latencies.length / seconds, 1),
		errors: Object.values(load.errors).reduce((total, value) => total + value, 0),
		non2xx: load.statuses.filter((status) => status < 200 || status > 299).length,
		statusCounts,
		latencyP50: round(percentile(latencies, 50)),
		latencyP90: round(percentile(latencies, 90)),
		latencyP99: round(percentile(latencies, 99)),
		latencyMax: round(latencies.at(-1) ?? Number.NaN),
		latencyMean: round(mean),
		ttfbP50: round(percentile(ttfbs, 50)),
		ttfbP99: round(percentile(ttfbs, 99)),
		mibPerSec: round(bytes / MIB / seconds),
		serverRssPeakMiB: round(server.rssPeakBytes / MIB, 1),
		serverCpuSec: round(server.cpuMs / 1000),
		serverCpuPct: round((server.cpuMs / load.wallMs) * 100, 1),
		serverCpuMsPerRequest: round(server.cpuMs / Math.max(1, latencies.length), 3),
		mockCpuPct: round((mockCpuMs / load.wallMs) * 100, 1),
		clientCpuPct: round((load.clientCpuMs / load.wallMs) * 100, 1),
		extra: Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, round(value)])),
	}
}

/** Across runs: the median, and the min and max, of each number. */
export interface Spread {
	median: number
	min: number
	max: number
}

export type Summary = Record<string, Spread>

function median(values: readonly number[]): number {
	const sorted = values.toSorted((first, second) => first - second)
	const middle = Math.floor(sorted.length / 2)

	return sorted.length % 2 === 1
		? (sorted[middle] ?? Number.NaN)
		: ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2
}

/** Every number of a window, extras as `extra.<name>`. */
function flatten({
	statusCounts: _statusCounts,
	extra,
	...numbers
}: WindowMetrics): Map<string, number> {
	return new Map([
		...Object.entries(numbers),
		...Object.entries(extra).map(([key, value]): [string, number] => [`extra.${key}`, value]),
	])
}

function spread(values: readonly number[]): Spread {
	return {
		median: round(median(values)),
		min: round(Math.min(...values)),
		max: round(Math.max(...values)),
	}
}

export function summarize(runs: readonly WindowMetrics[]): Summary {
	const flat = runs.map((run) => flatten(run))
	const keys = [...(flat[0]?.keys() ?? [])]

	return Object.fromEntries(
		keys.map((key) => [key, spread(flat.map((run) => run.get(key) ?? Number.NaN))]),
	)
}

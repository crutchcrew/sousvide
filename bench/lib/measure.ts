/* One case: warm-up, then measured runs with the server tree and the mock sampled alongside. */
import type { Case, Context } from './case'
import { PORTS } from './env'
import { type LoadSpec, runLoad } from './load'
import { log, warn } from './log'
import { monitorTree, sampleTree } from './process-stats'
import type { CaseResult } from './result'
import { summarize, type WindowMetrics, windowMetrics } from './stats'

export interface Processes {
	server: number
	mock: number
}

function describeRun(name: string, metrics: WindowMetrics): string {
	const parts = [
		`${metrics.rps} req/s`,
		`p50 ${metrics.latencyP50} ms`,
		`p99 ${metrics.latencyP99} ms`,
		metrics.mibPerSec > 1 ? `${metrics.mibPerSec} MiB/s` : '',
		`RSS ${metrics.serverRssPeakMiB} MiB`,
		`server CPU ${metrics.serverCpuPct}%`,
		`client CPU ${metrics.clientCpuPct}%`,
		metrics.non2xx > 0 ? `statuses ${JSON.stringify(metrics.statusCounts)}` : '',
		metrics.errors > 0 ? `${metrics.errors} errors` : '',
		Object.keys(metrics.extra).length > 0 ? JSON.stringify(metrics.extra) : '',
	]

	return `  ${name}: ${parts.filter(Boolean).join(', ')}`
}

export interface Measurement {
	ctx: Context
	processes: Processes
	scratch: string
}

async function measureRun(
	entry: Case,
	{ ctx, processes, scratch }: Measurement,
	{ spec, run }: { spec: LoadSpec; run: number },
): Promise<WindowMetrics> {
	const hooks = entry.run?.(ctx, run) ?? {}
	const mockBefore = await sampleTree(processes.mock)
	const monitor = monitorTree(processes.server)
	const during = hooks.during?.()

	const runSpec = { ...spec }

	if (hooks.counterStart !== undefined) {
		runSpec.counterStart = hooks.counterStart
	}

	const load = await runLoad(runSpec, scratch, entry.clientProcesses)

	const duringResult = (await during) ?? {}
	const server = await monitor.stop()
	const mockAfter = await sampleTree(processes.mock)
	const extra = hooks.analyze?.(load, duringResult) ?? duringResult

	return windowMetrics(load, { server, mockCpuMs: mockAfter.cpuMs - mockBefore.cpuMs }, extra)
}

export async function measureCase(
	entry: Case,
	measurement: Measurement,
	runs: number,
): Promise<CaseResult> {
	const { ctx, scratch } = measurement
	const load = await entry.setup(ctx)

	const spec: LoadSpec = {
		...load,
		baseURL: entry.target === 'mock' ? `http://127.0.0.1:${PORTS.mock}` : ctx.baseURL,
		durationMs: entry.warmupMs,
		connections: entry.connections,
	}

	const warmup = await runLoad(spec, scratch, entry.clientProcesses)
	const statuses = [...new Set(warmup.statuses)]

	if (Object.keys(warmup.errors).length > 0 || statuses.some((status) => status > 299)) {
		warn(
			`  warm-up of ${entry.name}: statuses ${statuses.join(',')}, errors ${JSON.stringify(warmup.errors)}`,
		)
	}

	const measured: WindowMetrics[] = []

	for (let run = 0; run < runs; run += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Runs are sequential by design
		const metrics = await measureRun(entry, measurement, {
			spec: { ...spec, durationMs: entry.durationMs },
			run,
		})

		measured.push(metrics)
		log(describeRun(`${entry.name} run ${run + 1}/${runs}`, metrics))
	}

	return {
		description: entry.description,
		connections: entry.connections,
		warmupMs: entry.warmupMs,
		durationMs: entry.durationMs,
		runs: measured,
		summary: summarize(measured),
	}
}

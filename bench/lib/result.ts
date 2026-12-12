/* The shape of bench/results/<label>.json, and the provenance it records. */
import { $, version } from 'bun'
import { arch, cpus, loadavg, platform, totalmem } from 'node:os'

import type { MockStats } from './mock-upstream'
import type { StackName } from './stack'
import type { Summary, WindowMetrics } from './stats'

export interface CaseResult {
	description: string
	connections: number
	warmupMs: number
	durationMs: number
	runs: WindowMetrics[]
	summary: Summary
}

export interface BenchResult {
	schema: 1
	label: string
	stack: StackName
	createdAt: string
	quick: boolean
	runs: number
	git: { sha: string; branch: string; dirty: boolean }
	machine: {
		platform: string
		arch: string
		cpu: string
		cores: number
		memoryGiB: number
		bun: string
		loadAverage: number[]
	}
	cases: Partial<Record<string, CaseResult>>
	/** What the app asked of hosts the mock only 404s (InnerTube, RYD…), over the whole run. */
	mockOther: MockStats['other']
}

export async function gitInfo(): Promise<BenchResult['git']> {
	const [sha, branch, status] = await Promise.all([
		$`git rev-parse HEAD`.quiet().text(),
		$`git rev-parse --abbrev-ref HEAD`.quiet().text(),
		$`git status --porcelain`.quiet().text(),
	])

	return { sha: sha.trim(), branch: branch.trim(), dirty: status.trim() !== '' }
}

export function machineInfo(): BenchResult['machine'] {
	return {
		platform: platform(),
		arch: arch(),
		cpu: cpus()[0]?.model ?? 'unknown',
		cores: cpus().length,
		memoryGiB: Math.round(totalmem() / 1024 ** 3),
		bun: version,
		loadAverage: loadavg().map((value) => Math.round(value * 100) / 100),
	}
}

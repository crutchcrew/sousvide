/*
 * RSS and CPU time of a whole process tree (the engine and its Bun child, or Bun alone), from `ps`,
 * which reports both on macOS and Linux without extra tools.
 */
import { $, sleep } from 'bun'

interface Row {
	pid: number
	ppid: number
	rssBytes: number
	cpuMs: number
}

/** `ps` TIME: `[[dd-]hh:]mm:ss[.cc]`. */
function parseCpuTime(value: string): number {
	const [days, clock = ''] = value.includes('-') ? value.split('-') : ['0', value]

	const seconds = clock
		.split(':')
		.map(Number)
		.reduce((total, part) => total * 60 + part, 0)

	return (Number(days) * 86_400 + seconds) * 1000
}

async function processTable(): Promise<Row[]> {
	const output = await $`ps -A -o pid= -o ppid= -o rss= -o time=`.quiet().text()

	return output
		.split('\n')
		.map((line) => line.trim().split(/\s+/u))
		.filter((fields) => fields.length === 4)
		.map(([pid = '', ppid = '', rss = '', time = '']) => ({
			pid: Number(pid),
			ppid: Number(ppid),
			rssBytes: Number(rss) * 1024,
			cpuMs: parseCpuTime(time),
		}))
}

export interface TreeSample {
	rssBytes: number
	cpuMs: number
	processes: number
}

/** The sum over `root` and every descendant alive right now. */
export async function sampleTree(root: number): Promise<TreeSample> {
	const rows = await processTable()
	const children = Map.groupBy(rows, (row) => row.ppid)
	const sample: TreeSample = { rssBytes: 0, cpuMs: 0, processes: 0 }
	const queue = rows.filter((row) => row.pid === root)

	for (let row = queue.pop(); row !== undefined; row = queue.pop()) {
		sample.rssBytes += row.rssBytes
		sample.cpuMs += row.cpuMs
		sample.processes += 1
		queue.push(...(children.get(row.pid) ?? []))
	}

	return sample
}

export interface TreeUsage {
	rssPeakBytes: number
	/** CPU time the tree used between start and stop. */
	cpuMs: number
}

export interface TreeMonitor {
	stop: () => Promise<TreeUsage>
}

/** Samples a tree every `intervalMs` until stopped: peak RSS, and CPU time across the window. */
export function monitorTree(root: number, intervalMs = 250): TreeMonitor {
	const stopped = new AbortController()
	const first = sampleTree(root)
	let peak = 0

	const loop = (async () => {
		const initial = await first
		peak = initial.rssBytes

		while (!stopped.signal.aborted) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- One sample at a time
			await sleep(intervalMs)
			// oxlint-disable-next-line eslint/no-await-in-loop -- As above
			const sample = await sampleTree(root)
			peak = Math.max(peak, sample.rssBytes)
		}
	})()

	return {
		async stop() {
			stopped.abort()
			await loop
			const [initial, last] = await Promise.all([first, sampleTree(root)])

			return {
				rssPeakBytes: Math.max(peak, last.rssBytes),
				cpuMs: last.cpuMs - initial.cpuMs,
			}
		},
	}
}

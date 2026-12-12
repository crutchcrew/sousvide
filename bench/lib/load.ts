/*
 * The load generator: a closed-loop HTTP client on Bun's fetch, run as its own process so it never
 * shares an event loop with the runner or the sampler. Each connection sends its next request when
 * the previous response has been read to the end. It reports every request (start, latency, time to
 * first byte, bytes, status) and its own CPU time, so a saturated client shows up in the results.
 *
 * `bun bench/lib/load.ts <spec.json> <out.json>`; the runner calls `runLoad`.
 */
import { argv, file, spawn, write } from 'bun'
import { join } from 'node:path'
import { cpuUsage } from 'node:process'

import { BENCH_DIR } from './env'
import { readOwnJson } from './json'

export interface LoadRequest {
	/** Path and query; `{n}` becomes a counter unique to each request (cold-cache URLs). */
	path: string
	method?: string
	headers?: Record<string, string>
	/** A body sent as is (set its `content-type` in `headers`). */
	body?: string
}

export interface LoadSpec {
	baseURL: string
	durationMs: number
	connections: number
	/** Used round-robin across all requests. */
	requests: LoadRequest[]
	/** The first `{n}`; give each run its own range so a cold run stays cold. */
	counterStart?: number
	/** Read bodies chunk by chunk and time the first chunk; otherwise time the headers. */
	stream?: boolean
	/** Set by `runLoad`: this process's share of the request sequence. */
	worker?: number
	workers?: number
}

export interface LoadResult {
	/** Epoch ms at which each request started. */
	starts: number[]
	latencies: number[]
	ttfbs: number[]
	bytes: number[]
	statuses: number[]
	/** Requests that failed without a response (connection errors, timeouts), by message. */
	errors: Record<string, number>
	wallMs: number
	/** The busiest client process's CPU time: near `wallMs` means the client may be the bottleneck. */
	clientCpuMs: number
}

const REQUEST_TIMEOUT_MS = 60_000

function now(): number {
	return performance.timeOrigin + performance.now()
}

async function readBody(
	response: Response,
	stream: boolean,
	startedAt: number,
): Promise<{ bytes: number; ttfb: number }> {
	if (!stream || response.body === null) {
		const ttfb = now() - startedAt
		const body = await response.arrayBuffer()

		return { bytes: body.byteLength, ttfb }
	}

	let bytes = 0
	let ttfb = -1

	const counter = new WritableStream<Uint8Array>({
		write: (chunk) => {
			if (ttfb < 0) {
				ttfb = now() - startedAt
			}

			bytes += chunk.byteLength
		},
	})

	await response.body.pipeTo(counter)

	return { bytes, ttfb: ttfb < 0 ? now() - startedAt : ttfb }
}

async function generate(spec: LoadSpec): Promise<LoadResult> {
	const result: LoadResult = {
		starts: [],
		latencies: [],
		ttfbs: [],
		bytes: [],
		statuses: [],
		errors: {},
		wallMs: 0,
		clientCpuMs: 0,
	}

	const cpuBefore = cpuUsage()
	const begin = now()
	const deadline = begin + spec.durationMs
	const worker = spec.worker ?? 0
	const workers = spec.workers ?? 1
	let next = 0

	async function connection(): Promise<void> {
		while (now() < deadline) {
			// Workers interleave, so together they walk the request list (and `{n}`) like one client.
			const index = worker + next * workers
			next += 1
			const request = spec.requests[index % spec.requests.length]

			if (request === undefined) {
				return
			}

			const url = `${spec.baseURL}${request.path.replaceAll('{n}', String((spec.counterStart ?? 0) + index))}`
			const startedAt = now()

			try {
				// oxlint-disable-next-line eslint/no-await-in-loop -- A closed loop: one request at a time per connection
				const response = await fetch(url, {
					method: request.method ?? 'GET',
					headers: request.headers,
					body: request.body,
					redirect: 'manual',
					signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
				})

				// oxlint-disable-next-line eslint/no-await-in-loop -- As above
				const { bytes, ttfb } = await readBody(response, spec.stream === true, startedAt)
				result.starts.push(startedAt)
				result.latencies.push(now() - startedAt)
				result.ttfbs.push(ttfb)
				result.bytes.push(bytes)
				result.statuses.push(response.status)
			} catch (error) {
				const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
				result.errors[message] = (result.errors[message] ?? 0) + 1
			}
		}
	}

	await Promise.all(Array.from({ length: spec.connections }, connection))
	result.wallMs = now() - begin
	const cpu = cpuUsage(cpuBefore)
	result.clientCpuMs = (cpu.user + cpu.system) / 1000

	return result
}

async function runWorker(spec: LoadSpec, scratch: string): Promise<LoadResult> {
	const id = crypto.randomUUID()
	const specPath = join(scratch, `load-${id}.json`)
	const outPath = join(scratch, `load-${id}.out.json`)
	await write(specPath, JSON.stringify(spec))

	const child = spawn(['bun', join(BENCH_DIR, 'lib/load.ts'), specPath, outPath], {
		stdout: 'inherit',
		stderr: 'inherit',
	})

	if ((await child.exited) !== 0) {
		throw new Error('The load generator failed')
	}

	const result = await readOwnJson<LoadResult>(outPath)
	await file(specPath).delete()
	await file(outPath).delete()

	return result
}

/**
 * Runs one load window in `processes` child processes that split the connections, and merges what
 * they measured. Several processes keep a fast route (or gigabytes of media) from saturating one
 * client event loop.
 */
export async function runLoad(spec: LoadSpec, scratch: string, processes = 1): Promise<LoadResult> {
	if (spec.connections % processes !== 0) {
		throw new Error(
			`${spec.connections} connections don't split across ${processes} client processes`,
		)
	}

	const parts = await Promise.all(
		Array.from({ length: processes }, async (_, worker) => {
			const part = await runWorker(
				{ ...spec, connections: spec.connections / processes, worker, workers: processes },
				scratch,
			)

			return part
		}),
	)

	const merged: LoadResult = {
		starts: [],
		latencies: [],
		ttfbs: [],
		bytes: [],
		statuses: [],
		errors: {},
		wallMs: 0,
		clientCpuMs: 0,
	}

	for (const part of parts) {
		merged.starts = [...merged.starts, ...part.starts]
		merged.latencies = [...merged.latencies, ...part.latencies]
		merged.ttfbs = [...merged.ttfbs, ...part.ttfbs]
		merged.bytes = [...merged.bytes, ...part.bytes]
		merged.statuses = [...merged.statuses, ...part.statuses]
		merged.wallMs = Math.max(merged.wallMs, part.wallMs)
		merged.clientCpuMs = Math.max(merged.clientCpuMs, part.clientCpuMs)

		for (const [message, count] of Object.entries(part.errors)) {
			merged.errors[message] = (merged.errors[message] ?? 0) + count
		}
	}

	return merged
}

if (import.meta.main) {
	const [specPath = '', outPath = ''] = argv.slice(2)
	const result = await generate(await readOwnJson<LoadSpec>(specPath))
	await write(outPath, JSON.stringify(result))
}

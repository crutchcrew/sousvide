import { invariant } from '@crutchcrew/invariant'

import { getYoutubeRequestCount } from '../cache'
import { sqlite } from '../db'
import { collect, counter, gauge } from '../metrics'

interface Job {
	name: string
	intervalMs: number
	jitterMs?: number
	firstDelayMs?: () => number | Promise<number>
	run: () => Promise<{ count?: number } | undefined>
}

interface JobStats {
	runs: number
	failures: number
	consecutiveFailures: number
	running: boolean
	lastStartedAt: number | null
	lastDurationMs: number | null
	lastError: string | null
}

interface Runner {
	stop: () => Promise<void>
	finished: () => Promise<void>
}

declare global {
	var sousvideJobRunner: Runner | undefined
	var sousvideJobOwner: string | undefined
}

globalThis.sousvideJobOwner ??= crypto.randomUUID()

const owner = globalThis.sousvideJobOwner

const jobs = new Map<string, Job>()

// oxlint-disable-next-line typescript/no-unsafe-assignment
const stats: Record<string, JobStats> = Object.create(null)

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const running = new Set<Promise<void>>()

let started = false

let stopped = false

let stopping: Promise<void> | null = null

let ready: Promise<unknown> = Promise.resolve()

function isStopped(): boolean {
	return stopped
}

const runs = counter('job_runs_total', 'Job runs started')

const failures = counter('job_failures_total', 'Failed job runs')

const consecutiveFailures = gauge('job_consecutive_failures', 'Consecutive failed job runs')

const duration = gauge('job_last_duration_seconds', 'Duration of the last completed job run')

const active = gauge('job_running', 'Whether a job is currently running')

collect('jobs', () => {
	for (const [job, state] of Object.entries(jobStats())) {
		runs.set(state.runs, { job })
		failures.set(state.failures, { job })
		consecutiveFailures.set(state.consecutiveFailures, { job })
		duration.set((state.lastDurationMs ?? 0) / 1000, { job })
		active.set(state.running ? 1 : 0, { job })
	}
})

/**
 * Wraps a counting job for `registerJob`: logs the item count and YouTube requests of a tick,
 * skipping idle ticks (count 0) so the server log stays clean during quiet periods.
 */
export function tick(
	name: string,
	// oxlint-disable-next-line eslint/no-shadow
	run: () => Promise<{ count: number }>,
): () => Promise<undefined> {
	return async (): Promise<undefined> => {
		const start = Date.now()
		const requestsBefore = getYoutubeRequestCount()
		const { count } = await run()
		const requests = getYoutubeRequestCount() - requestsBefore

		if (count > 0) {
			invariant.log(`[jobs] ${name}: count=${count} requests=${requests} ms=${Date.now() - start}`)
		}
	}
}

/** Atomic compare-and-set; ownership is checked by RETURNING from the same statement. */
// oxlint-disable-next-line eslint/no-shadow
export function acquireLease(name: string, owner: string, ttlMs: number): boolean {
	const now = Date.now()

	return Boolean(
		sqlite
			.query(
				`INSERT INTO job_leases (name, owner, expires_at) VALUES (?, ?, ?)
			ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
			WHERE job_leases.expires_at <= ? OR job_leases.owner = excluded.owner
			RETURNING owner`,
			)
			.get(name, owner, now + ttlMs, now),
	)
}

// oxlint-disable-next-line eslint/no-shadow
export function releaseLease(name: string, owner: string): void {
	sqlite.query('DELETE FROM job_leases WHERE name = ? AND owner = ?').run(name, owner)
}

export function registerJob(job: Job): void {
	jobs.set(job.name, job)
	stats[job.name] ??= {
		runs: 0,
		failures: 0,
		consecutiveFailures: 0,
		running: false,
		lastStartedAt: null,
		lastDurationMs: null,
		lastError: null,
	}
}

export function jobStats(): Record<string, JobStats> {
	return Object.fromEntries(Object.entries(stats).map(([name, value]) => [name, { ...value }]))
}

async function schedule(name: string, firstRun: boolean): Promise<void> {
	if (stopped) {
		return
	}

	// oxlint-disable-next-line typescript/no-non-null-assertion
	const job = jobs.get(name)!
	const jitter = job.jitterMs ?? job.intervalMs * 0.1
	let delay = Math.max(0, job.intervalMs + (Math.random() * 2 - 1) * jitter)

	if (firstRun && job.firstDelayMs) {
		try {
			delay = await job.firstDelayMs()
		} catch (error) {
			invariant.error(`[jobs] ${name}: failed to determine first delay:`, error)
		}
	}

	if (isStopped()) {
		return
	}

	const timer = setTimeout(() => {
		timers.delete(name)

		const task = run(name).finally(() => {
			running.delete(task)
			// oxlint-disable-next-line eslint/no-void
			void schedule(name, false)
		})

		running.add(task)
	}, delay)

	timer.unref()
	timers.set(name, timer)
}

async function run(name: string): Promise<void> {
	const state = stats[name]

	try {
		// Renewed by every run (refresh-channels runs every ~2 min), so leadership stays put while this
		// process is alive; a dead leader's lease lapses and another process takes over within 10 min.
		if (!acquireLease('jobs', owner, 10 * 60_000)) {
			return
		}

		state.running = true
		state.runs += 1
		state.lastStartedAt = Date.now()
		// oxlint-disable-next-line typescript/no-non-null-assertion
		const result = await jobs.get(name)!.run()
		state.consecutiveFailures = 0
		state.lastError = null

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (result?.count && result.count > 0) {
			invariant.log(`[jobs] ${name}: ms=${Date.now() - state.lastStartedAt} count=${result.count}`)
		}
	} catch (error) {
		state.failures += 1
		state.consecutiveFailures += 1
		state.lastError = error instanceof Error ? error.message : String(error)
		invariant.error(`[jobs] ${name} failed:`, error)
	} finally {
		if (state.running) {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			state.lastDurationMs = Date.now() - state.lastStartedAt!
		}

		state.running = false
	}
}

/** Runs a job now, off its schedule; its stats once it finishes, or null. `/api/bench/jobs` only. */
export async function runJobNow(name: string): Promise<JobStats | null> {
	if (!jobs.has(name) || stopped) {
		return null
	}

	const task = run(name)
	running.add(task)
	await task.finally(() => {
		running.delete(task)
	})

	return { ...stats[name] }
}

const instance: Runner = {
	stop: stopJobs,
	finished: async () => {
		await ready
		await Promise.allSettled(running)
	},
}

export function startJobs(): void {
	if (started || stopped) {
		return
	}

	started = true
	const previous = globalThis.sousvideJobRunner
	globalThis.sousvideJobRunner = instance
	// A reload clears old timers immediately, then waits for old work before scheduling new work.
	// oxlint-disable-next-line typescript/promise-function-async
	ready = previous ? previous.stop().then(() => previous.finished()) : Promise.resolve()
	// oxlint-disable-next-line eslint/no-void
	void ready.then(() => {
		if (stopped || globalThis.sousvideJobRunner !== instance) {
			return
		}

		for (const name of jobs.keys()) {
			// oxlint-disable-next-line eslint/no-void
			void schedule(name, true)
		}
	})
}

// oxlint-disable-next-line typescript/promise-function-async
export function stopJobs(): Promise<void> {
	if (stopping) {
		return stopping
	}

	stopped = true

	for (const timer of timers.values()) {
		clearTimeout(timer)
	}

	timers.clear()
	stopping = (async () => {
		let timeout: ReturnType<typeof setTimeout> | undefined

		const finished = await Promise.race([
			instance.finished().then(() => true),
			new Promise<false>((resolve) => {
				timeout = setTimeout(() => {
					resolve(false)
				}, 10_000)
			}),
		])

		clearTimeout(timeout)

		// A job still running keeps the lease: another process must not start jobs while this one may
		// still be writing. The lease then lapses through its TTL.
		if (finished) {
			releaseLease('jobs', owner)
		} else {
			invariant.warn('[jobs] stopped with jobs still running; leaving the lease to expire')
		}
	})()

	return stopping
}

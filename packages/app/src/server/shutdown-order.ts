import { invariant } from '@crutchcrew/invariant'

/**
 * Stops admitting jobs first, then waits for the process shutdown hooks, then for the jobs to
 * finish. `stopJobs` must cancel its timers before its first await, so a job cannot start while a
 * hook (the Bonjour goodbye) is still running, and a job that overruns keeps its own time budget.
 * Calls `hooksDone` once the hooks finished.
 */
export async function stopJobsAroundHooks({
	stopJobs,
	runHooks,
	hooksDone,
}: {
	stopJobs: () => Promise<void>
	runHooks: () => Promise<void>
	hooksDone: () => void
}): Promise<void> {
	const stopping = (async () => {
		try {
			await stopJobs()
		} catch (error) {
			invariant.error('[lifecycle] stopping jobs failed:', error)
		}
	})()

	await runHooks()
	hooksDone()
	await stopping
}

import { describe, expect, it, spyOn } from 'bun:test'

import { stopJobsAroundHooks } from './shutdown-order'

describe('shutdown order', () => {
	it('stops admitting jobs before a pending hook finishes and awaits the jobs after it', async () => {
		const events: string[] = []
		const hooks = Promise.withResolvers<true>()
		const jobs = Promise.withResolvers<true>()

		const shutdown = stopJobsAroundHooks({
			async stopJobs() {
				events.push('admission stopped')
				await jobs.promise
				events.push('jobs finished')
			},
			async runHooks() {
				events.push('hooks started')
				await hooks.promise
				events.push('hooks finished')
			},
			hooksDone() {
				events.push('hooks done')
			},
		})

		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(events).toEqual(['admission stopped', 'hooks started'])

		hooks.resolve(true)
		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(events).toEqual(['admission stopped', 'hooks started', 'hooks finished', 'hooks done'])

		jobs.resolve(true)
		await shutdown
		expect(events.at(-1)).toBe('jobs finished')
	})

	it('logs a failing stop once and still runs the hooks', async () => {
		const error = spyOn(console, 'error').mockImplementation(() => {
			/* Capture the expected error. */
		})

		const events: string[] = []

		try {
			await stopJobsAroundHooks({
				async stopJobs() {
					await Promise.resolve()
					throw new Error('lease')
				},
				async runHooks() {
					await Promise.resolve()
					events.push('hooks')
				},
				hooksDone() {
					events.push('done')
				},
			})
			expect(events).toEqual(['hooks', 'done'])
			expect(error).toHaveBeenCalledTimes(1)
		} finally {
			error.mockRestore()
		}
	})
})

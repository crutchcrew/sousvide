import { describe, expect, it, spyOn } from 'bun:test'

import { jobStats, registerJob, runJobNow, startJobs, stopJobs } from './runner'

describe('job runner', () => {
	it('uses firstDelayMs only for the first run', async () => {
		const setTimeoutSpy = spyOn(globalThis, 'setTimeout')
		const firstRunCallbacks: (() => void)[] = []

		const firstRun = new Promise<void>((resolve) => {
			firstRunCallbacks.push(resolve)
		})

		let runs = 0

		registerJob({
			name: 'runner-test',
			intervalMs: 10_000,
			jitterMs: 0,
			firstDelayMs: async () => {
				const delay = await Promise.resolve(5)

				return delay
			},
			run: async () => {
				await Promise.resolve()
				runs += 1

				if (runs === 1) {
					firstRunCallbacks[0]()
				}
			},
		})

		try {
			startJobs()
			await firstRun
			await globalThis.sousvideJobRunner?.finished()

			expect(setTimeoutSpy.mock.calls.slice(0, 2).map((call) => call[1])).toEqual([5, 10_000])
		} finally {
			await stopJobs()
			setTimeoutSpy.mockRestore()
		}
	})

	it('leaves a job the engine owns to the engine', async () => {
		registerJob(
			{
				name: 'engine-owned-test',
				intervalMs: 10_000,
				run: async () => {
					await Promise.resolve()
					throw new Error('the engine runs this job')
				},
			},
			new Set(['jobs:engine-owned-test']),
		)

		expect(jobStats()['engine-owned-test']).toBeUndefined()
		expect(await runJobNow('engine-owned-test')).toBeNull()
	})
})

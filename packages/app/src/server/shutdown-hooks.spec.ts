import { describe, expect, it, spyOn } from 'bun:test'
import { stderr } from 'node:process'

import { onProcessShutdown, runProcessShutdownHooks } from './shutdown-hooks'

describe('process shutdown hooks', () => {
	it('awaits async hooks shared by concurrent invocations and runs them once', async () => {
		const gate = Promise.withResolvers<true>()
		const calls: string[] = []
		onProcessShutdown(async () => {
			calls.push('started')
			await gate.promise
			calls.push('finished')
		})
		const first = runProcessShutdownHooks()
		const second = runProcessShutdownHooks()
		gate.resolve(true)
		await second
		expect(calls).toEqual(['started', 'finished'])
		await first
		await runProcessShutdownHooks()
		expect(calls).toEqual(['started', 'finished'])
	})

	it('cuts off a hanging hook and still runs the others', async () => {
		const warn = spyOn(stderr, 'write').mockReturnValue(true)
		const gate = Promise.withResolvers<true>()
		let completed = false
		onProcessShutdown(async () => {
			await gate.promise
		})
		onProcessShutdown(() => {
			completed = true
		})

		try {
			await runProcessShutdownHooks(10)
			expect(completed).toBe(true)
			expect(warn).toHaveBeenCalledWith('[lifecycle] process shutdown hooks timed out\n')
		} finally {
			gate.resolve(true)
			warn.mockRestore()
		}
	})

	it('logs thrown hooks and reads the same global set as another module copy', async () => {
		const warn = spyOn(stderr, 'write').mockReturnValue(true)
		const failure = new Error('hook failed')
		let completed = false
		onProcessShutdown(() => {
			throw failure
		})
		globalThis.sousvideShutdownHooks?.add(() => {
			completed = true
		})

		try {
			await runProcessShutdownHooks()
			expect(completed).toBe(true)
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('[lifecycle] process shutdown hook failed: Error: hook failed'),
			)
		} finally {
			warn.mockRestore()
		}
	})
})

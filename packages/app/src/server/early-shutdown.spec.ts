import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { createEarlyShutdown } from './early-shutdown'
import { isShutdownRequested, onProcessShutdown, runProcessShutdownHooks } from './shutdown-hooks'

// Other specs of the same run leave a lifecycle on globalThis, which would make the handler stand down.
function resetGlobals(): void {
	globalThis.sousvideLifecycle = undefined
	globalThis.sousvideShutdownHooks = undefined
	globalThis.sousvideRunningShutdownHooks = undefined
	globalThis.sousvideShutdownRequested = undefined
}

describe('early shutdown', () => {
	beforeEach(resetGlobals)
	afterEach(resetGlobals)

	it('runs the hooks once and exits when no lifecycle is loaded', async () => {
		const hook = mock<() => void>()
		const exit = mock<() => void>()
		onProcessShutdown(hook)
		const stop = createEarlyShutdown(exit)
		stop('SIGTERM')
		stop('SIGINT')
		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(hook).toHaveBeenCalledTimes(1)
		expect(exit).toHaveBeenCalledTimes(1)
	})

	it('hands over to a lifecycle that loaded while the hooks ran', async () => {
		const release = Promise.withResolvers<true>()

		const hook = mock(async () => {
			await release.promise
		})

		const exit = mock<() => void>()
		const shutdown = mock(async (_signal: string) => runProcessShutdownHooks())
		onProcessShutdown(hook)
		expect(isShutdownRequested()).toBe(false)
		createEarlyShutdown(exit)('SIGINT')
		expect(isShutdownRequested()).toBe(true)
		globalThis.sousvideLifecycle = { draining: false, inFlight: 0, shutdown }
		// The flag is not the lifecycle's own draining state, which the handoff relies on.
		expect(globalThis.sousvideLifecycle.draining).toBe(false)
		release.resolve(true)
		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(shutdown.mock.calls).toEqual([['SIGINT']])
		expect(hook).toHaveBeenCalledTimes(1)
		expect(exit).not.toHaveBeenCalled()
	})

	it('does not start a shutdown that is already under way', async () => {
		const release = Promise.withResolvers<true>()

		const hook = mock(async () => {
			await release.promise
		})

		const exit = mock<() => void>()
		const shutdown = mock<(signal: string) => Promise<void>>()
		onProcessShutdown(hook)
		createEarlyShutdown(exit)('SIGTERM')
		globalThis.sousvideLifecycle = { draining: true, inFlight: 0, shutdown }
		release.resolve(true)
		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(shutdown).not.toHaveBeenCalled()
		expect(exit).not.toHaveBeenCalled()
	})

	it('leaves signals to a lifecycle that is already loaded', async () => {
		const hook = mock<() => void>()
		const exit = mock<() => void>()
		globalThis.sousvideLifecycle = {
			draining: false,
			inFlight: 0,
			shutdown: mock<(signal: string) => Promise<void>>(),
		}
		onProcessShutdown(hook)
		createEarlyShutdown(exit)('SIGTERM')
		await new Promise((resolve) => {
			setTimeout(resolve, 10)
		})
		expect(hook).not.toHaveBeenCalled()
		expect(exit).not.toHaveBeenCalled()
	})
})

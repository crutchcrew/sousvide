import { stderr } from 'node:process'
import { format } from 'node:util'

type ProcessShutdownHook = () => void | Promise<void>

declare global {
	var sousvideShutdownHooks: Set<ProcessShutdownHook> | undefined
	var sousvideRunningShutdownHooks: Promise<void> | undefined
	var sousvideShutdownRequested: boolean | undefined
}

/**
 * Marks the process as shutting down before the request lifecycle exists to say so. The Bun
 * wrapper sets it on the first signal; the lifecycle treats it as draining, so requests that load
 * the middleware while the hooks run are refused.
 */
export function requestShutdown(): void {
	globalThis.sousvideShutdownRequested = true
}

export function isShutdownRequested(): boolean {
	return globalThis.sousvideShutdownRequested === true
}

export function onProcessShutdown(hook: ProcessShutdownHook): void {
	;(globalThis.sousvideShutdownHooks ??= new Set()).add(hook)
}

async function runHooks(hooks: ProcessShutdownHook[], timeoutMs: number): Promise<void> {
	const timeout = Promise.withResolvers<true>()

	const timer = setTimeout(() => {
		stderr.write('[lifecycle] process shutdown hooks timed out\n')
		timeout.resolve(true)
	}, timeoutMs)

	try {
		await Promise.race([
			Promise.allSettled(
				hooks.map(async (hook) => {
					try {
						await hook()
					} catch (error) {
						stderr.write(format('[lifecycle] process shutdown hook failed: %o\n', error))
					}
				}),
			),
			timeout.promise,
		])
	} finally {
		clearTimeout(timer)
	}
}

export async function runProcessShutdownHooks(timeoutMs = 1000): Promise<void> {
	// The Bun wrapper and the bundled middleware can both receive a signal during startup.
	if (globalThis.sousvideRunningShutdownHooks !== undefined) {
		await globalThis.sousvideRunningShutdownHooks

		return
	}

	const hooks = globalThis.sousvideShutdownHooks

	if (hooks === undefined || hooks.size === 0) {
		return
	}

	const pending = [...hooks]
	hooks.clear()
	globalThis.sousvideRunningShutdownHooks = Promise.resolve().then(async () =>
		runHooks(pending, timeoutMs),
	)

	try {
		await globalThis.sousvideRunningShutdownHooks
	} finally {
		globalThis.sousvideRunningShutdownHooks = undefined
	}
}

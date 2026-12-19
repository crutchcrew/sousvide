import process, { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'

import { closeDb } from './db'
import { stopJobs } from './jobs/runner'
import { isShutdownRequested, runProcessShutdownHooks } from './shutdown-hooks'
import { stopJobsAroundHooks } from './shutdown-order'

interface Lifecycle {
	draining: boolean
	inFlight: number
	onDrained?: () => void
	shutdown: (signal: string) => Promise<void>
}

declare global {
	var sousvideLifecycle: Lifecycle | undefined
}

const shutdownHooks = new Set<() => void>()

const previous = globalThis.sousvideLifecycle

globalThis.sousvideLifecycle ??= { draining: false, inFlight: 0, shutdown }

const state = globalThis.sousvideLifecycle

let awaitingProcessHooks = false

state.shutdown = shutdown

export function isDraining(): boolean {
	return state.draining || isShutdownRequested()
}

/** Registers a synchronous cleanup that runs, in registration order, after requests drain and before the database closes. */
export function onShutdown(hook: () => void): void {
	shutdownHooks.add(hook)
}

export function beginRequest(): void {
	state.inFlight += 1
}

export function endRequest(): void {
	state.inFlight -= 1

	if (state.inFlight === 0) {
		state.onDrained?.()
	}
}

async function waitForRequests(): Promise<void> {
	if (state.inFlight === 0) {
		return
	}

	await new Promise<void>((resolve) => {
		const timer = setTimeout(finish, 10_000)

		function finish() {
			clearTimeout(timer)
			state.onDrained = undefined
			resolve()
		}

		state.onDrained = finish
	})
}

async function shutdown(signal: string): Promise<void> {
	state.draining = true
	awaitingProcessHooks = true
	await stopJobsAroundHooks({
		stopJobs,
		runHooks: runProcessShutdownHooks,
		hooksDone() {
			awaitingProcessHooks = false
			invariant.log(`[lifecycle] ${signal} received — draining requests and stopping jobs`)
		},
	})

	await waitForRequests()

	for (const hook of shutdownHooks) {
		try {
			hook()
		} catch (error) {
			invariant.error('[lifecycle] shutdown hook failed:', error)
		}
	}

	try {
		closeDb()
	} catch (error) {
		invariant.error('[lifecycle] database close failed:', error)
	}

	exit(0)
}

if (!previous) {
	// oxlint-disable-next-line eslint/func-style
	const handleSignal = (signal: string) => {
		if (!state.draining) {
			// oxlint-disable-next-line eslint/no-void
			void state.shutdown(signal)

			return
		}

		if (!awaitingProcessHooks) {
			exit(0)
		}
	}

	process.on('SIGTERM', () => {
		handleSignal('SIGTERM')
	})
	process.on('SIGINT', () => {
		handleSignal('SIGINT')
	})
}

import { requestShutdown, runProcessShutdownHooks } from './shutdown-hooks'

/**
 * A signal handler for the time before the first request loads the request lifecycle, which owns
 * signals afterwards. It runs the process shutdown hooks once. A request that loaded the
 * lifecycle meanwhile gets the shutdown handed over, otherwise the process exits. The lifecycle's
 * own run of the hooks finds none left.
 */
export function createEarlyShutdown(exitCleanly: () => void): (signal: string) => void {
	let stopping = false

	return (signal) => {
		if (stopping || globalThis.sousvideLifecycle !== undefined) {
			return
		}

		stopping = true
		requestShutdown()

		runProcessShutdownHooks()
			.catch(() => null)
			.then(() => {
				const lifecycle = globalThis.sousvideLifecycle

				if (lifecycle === undefined) {
					exitCleanly()

					return
				}

				// A second signal can have started the lifecycle's shutdown while the hooks ran.
				if (!lifecycle.draining) {
					lifecycle.shutdown(signal).catch(exitCleanly)
				}
			})
			.catch(exitCleanly)
	}
}

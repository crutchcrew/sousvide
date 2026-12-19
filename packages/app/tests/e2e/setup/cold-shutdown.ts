import { mock } from 'bun:test'
import process from 'node:process'

// oxlint-disable-next-line bun:test/require-hook -- This subprocess preload must install the mock before the server entry loads.
await mock.module('../../../src/server/bonjour', () => ({
	startBonjour() {
		process.send?.('ready')

		return {
			async stop() {
				process.send?.('draining')

				await new Promise<void>((resolve) => {
					process.once('message', () => {
						resolve()
					})
				})
			},
		}
	},
}))

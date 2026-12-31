import { env } from 'bun'
import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { Innertube } from 'youtubei.js'

import { warmUpPlaybackClient } from './innertube'

describe('playback client warm-up', () => {
	const nodeEnv = env.NODE_ENV
	const shutdownRequested = globalThis.sousvideShutdownRequested

	afterEach(() => {
		mock.restore()
		env.NODE_ENV = nodeEnv
		globalThis.sousvideShutdownRequested = shutdownRequested
	})

	it('starts without waiting and logs a rejected build', async () => {
		env.NODE_ENV = 'production'
		const pending = Promise.withResolvers<Innertube>()
		const create = spyOn(Innertube, 'create').mockReturnValueOnce(pending.promise)

		const warn = spyOn(invariant, 'warn').mockImplementation(() => {
			/* Keep the warm-up isolated from external services and test output. */
		})

		warmUpPlaybackClient()
		expect(create).toHaveBeenCalledTimes(1)
		const failure = new Error('offline')
		pending.reject(failure)
		await pending.promise.catch(() => null)
		await Promise.resolve()
		expect(warn).toHaveBeenCalledWith('[playback] client warm-up failed:', failure)
	})

	it('skips speculative requests in tests', () => {
		env.NODE_ENV = 'test'
		const create = spyOn(Innertube, 'create')
		warmUpPlaybackClient()
		expect(create).not.toHaveBeenCalled()
	})

	it('skips speculative requests during shutdown', () => {
		env.NODE_ENV = 'production'
		globalThis.sousvideShutdownRequested = true
		const create = spyOn(Innertube, 'create')
		warmUpPlaybackClient()
		expect(create).not.toHaveBeenCalled()
	})
})

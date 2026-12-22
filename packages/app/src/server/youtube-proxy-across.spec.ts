import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { stubFetch } from '#tests/helpers/proxy-rotation'

import { acrossRotation } from './youtube-proxy'
import { createProxyRotation } from './youtube-proxy-rotation'

const DROPPED = new Error('ECONNRESET')

/** A rotation that stays in flight until `finish` is called. */
function startRotation(): () => Promise<boolean> {
	const { promise, resolve } = Promise.withResolvers<Response>()
	spyOn(globalThis, 'fetch').mockImplementation(stubFetch(async () => promise))
	const flight = createProxyRotation({ url: 'http://proxy.test/rotate' })('bot check')

	return async () => {
		resolve(new Response('new address'))

		return flight
	}
}

async function answer(): Promise<Response> {
	return new Response('answer')
}

describe('requests around a proxy rotation', () => {
	afterEach(() => {
		spyOn(globalThis, 'fetch').mockRestore()
	})

	it('holds a request until the rotation in flight is over', async () => {
		const finish = startRotation()
		const send = mock(answer)
		const response = acrossRotation(send)
		await Promise.resolve()
		expect(send).not.toHaveBeenCalled()

		await finish()
		const answered = await response
		expect(await answered.text()).toBe('answer')
		expect(send).toHaveBeenCalledTimes(1)
	})

	it('sends a request the rotation cut off once more, after the rotation', async () => {
		const cut = Promise.withResolvers<Response>()
		const send = mock(answer).mockImplementationOnce(async () => cut.promise)
		const response = acrossRotation(send)
		// Lets the request go out before the rotation starts.
		await Promise.resolve()
		await Promise.resolve()
		expect(send).toHaveBeenCalledTimes(1)

		const finish = startRotation()
		cut.reject(DROPPED)
		await finish()

		const answered = await response
		expect(await answered.text()).toBe('answer')
		expect(send).toHaveBeenCalledTimes(2)
	})

	it('reports a failure that no rotation explains', async () => {
		const send = mock(async (): Promise<Response> => {
			throw DROPPED
		})

		expect(await acrossRotation(send).catch((error) => error)).toBe(DROPPED)
		expect(send).toHaveBeenCalledTimes(1)
	})

	it('stops waiting when the caller gives up', async () => {
		const finish = startRotation()
		const controller = new AbortController()

		const send = mock(async (): Promise<Response> => {
			throw controller.signal.reason
		})

		const response = acrossRotation(send, controller.signal).catch((error) => error)
		controller.abort(DROPPED)

		expect(await response).toBe(DROPPED)
		expect(send).toHaveBeenCalledTimes(1)
		await finish()
	})
})

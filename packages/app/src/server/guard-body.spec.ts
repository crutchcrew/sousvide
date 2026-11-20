import { describe, expect, it } from 'bun:test'

import { guardBody } from './guard-body'

/** A source whose reads resolve only when `release` is called, like a slow upstream socket. */
function slowSource() {
	let controllerRef!: ReadableStreamDefaultController<Uint8Array>
	let release!: (chunk?: Uint8Array) => void
	let fail!: (error: Error) => void

	const pulled = Promise.withResolvers<null>()

	const source = new ReadableStream<Uint8Array>({
		// oxlint-disable-next-line typescript/promise-function-async
		pull: () =>
			new Promise<void>((resolve, reject) => {
				pulled.resolve(null)
				fail = reject
				release = (chunk) => {
					resolve()

					try {
						if (chunk) {
							controllerRef.enqueue(chunk)
						}
					} catch {
						// The guard already cancelled this source.
					}
				}
			}),
		start: (c) => {
			controllerRef = c
		},
	})

	return {
		source,
		pulled: pulled.promise,
		release: (chunk?: Uint8Array) => {
			release(chunk)
		},
		fail: (e: Error) => {
			fail(e)
		},
	}
}

async function collect(stream: ReadableStream<Uint8Array>) {
	const chunks: number[] = []

	for await (const chunk of stream) {
		chunks.push(...chunk)
	}

	return chunks
}

describe('guardBody', () => {
	it('passes the body through', async () => {
		const source = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new Uint8Array([1, 2]))
				c.enqueue(new Uint8Array([3]))
				c.close()
			},
		})

		expect(await collect(guardBody(source))).toEqual([1, 2, 3])
	})

	it('ends the body early when upstream fails mid-response', async () => {
		let n = 0

		const source = new ReadableStream<Uint8Array>({
			pull(c) {
				// oxlint-disable-next-line eslint/no-plusplus
				if (n++ === 0) {
					c.enqueue(new Uint8Array([1]))
				} else {
					c.error(new TypeError('The socket connection was closed unexpectedly.'))
				}
			},
		})

		expect(await collect(guardBody(source))).toEqual([1])
	})

	it('a read that resolves after the client cancelled does not throw', async () => {
		const { source, release, pulled } = slowSource()
		const guarded = guardBody(source)
		const reader = guarded.getReader()

		const pending = reader.read()
		await pulled
		await reader.cancel()
		// oxlint-disable-next-line eslint/no-inline-comments
		release(new Uint8Array([9])) // Upstream answers after the client is gone

		await pending
		// Reaching this point without an unhandled rejection is the assertion.
		expect(true).toBe(true)
	})

	it('an upstream error after the client cancelled is not reported', async () => {
		const { source, fail, pulled } = slowSource()
		const reader = guardBody(source).getReader()

		const pending = reader.read()
		await pulled
		await reader.cancel()
		fail(new Error('boom'))

		await pending
		expect(true).toBe(true)
	})
})

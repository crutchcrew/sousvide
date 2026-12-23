import { describe, expect, it } from 'bun:test'

import { streamParts, type Part, type Parts } from './stream'

function* now(): Generator<Part> {
	yield 'Soup '
	yield new TextEncoder().encode('“à la” 🍲')
}

async function* later(): AsyncGenerator<Part> {
	yield await Promise.resolve('Soup ')
	yield '“à la” 🍲'
}

function* failing(): Generator<Part> {
	yield 'one'
	throw new Error('The database is gone')
}

async function textOf(parts: Parts): Promise<string> {
	const text = await new Response(streamParts(parts)).text()

	return text
}

describe('streamParts', () => {
	it('sends text and bytes from a generator, one that waits too', async () => {
		expect(await textOf(now())).toBe('Soup “à la” 🍲')
		expect(await textOf(later())).toBe('Soup “à la” 🍲')
	})

	it('makes a part only when it is asked for, and ends the generator when the client leaves', async () => {
		const log: string[] = []

		function* parts(): Generator<Part> {
			try {
				for (const part of ['one', 'two', 'three']) {
					log.push(part)
					yield part
				}
			} finally {
				log.push('closed')
			}
		}

		const reader = streamParts(parts()).getReader()
		expect(log).toEqual([])

		await reader.read()
		expect(log).toEqual(['one'])

		await reader.cancel()
		expect(log).toEqual(['one', 'closed'])
	})

	it('stops when the client leaves while a part is being made', async () => {
		const waiting = Promise.withResolvers<Part>()
		const started = Promise.withResolvers<null>()
		let closed = false

		async function* parts(): AsyncGenerator<Part> {
			try {
				started.resolve(null)
				yield await waiting.promise
				yield 'never'
			} finally {
				closed = true
			}
		}

		const reader = streamParts(parts()).getReader()
		const read = reader.read()
		await started.promise
		const cancelled = reader.cancel()
		waiting.resolve('late')
		await cancelled

		expect(await read).toEqual({ done: true, value: undefined })
		expect(closed).toBe(true)
	})

	it('fails the download when a part fails', async () => {
		const reader = streamParts(failing()).getReader()
		await reader.read()

		expect(async () => reader.read()).toThrow('The database is gone')
	})
})

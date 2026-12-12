import { expect } from 'bun:test'

import { TICKET_HEADER } from '#/lib/ticket'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import { fetchSpy, playbackFactory, sabrEngine } from './engine-sabr-test-harness'

export async function sabrTicketRecovery(): Promise<void> {
	const now = Math.floor(Date.now() / 1000)
	const signature = 'a'.repeat(43)
	const oldTicket = `${now}.${now + 800}.abcdefghijk.${signature}`
	const newTicket = `${now}.${now + 900}.abcdefghijk.${signature}`
	const { engine, callback } = await sabrEngine(false, playbackFactory.build(), oldTicket)
	fetchSpy.mockClear()
	fetchSpy
		.mockResolvedValueOnce(new Response('', { status: 401 }))
		.mockResolvedValueOnce(Response.json(watchDocumentFactory.build({ ticket: newTicket })))
		.mockResolvedValueOnce(
			Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
		)

	await callback({})

	expect(
		fetchSpy.mock.calls.map(([url, options]) => [
			url,
			options?.method,
			new Headers(options?.headers).get(TICKET_HEADER),
		]),
	).toEqual([
		['/player/abcdefghijk/sabr', 'POST', oldTicket],
		['/api/watch/abcdefghijk?parts=ticket', undefined, oldTicket],
		['/player/abcdefghijk/sabr', 'POST', newTicket],
	])
	expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: newTicket })
}

export async function sabrReloadFailure(): Promise<void> {
	const { sabr, callback } = await sabrEngine()
	const contexts = new Map([[1, 'context']])
	Reflect.set(sabr, 'sabrContexts', contexts)
	fetchSpy.mockResolvedValueOnce(new Response('', { status: 500 }))
	const failed = await Promise.allSettled([callback({}), callback({})])
	expect(failed.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
	expect(contexts.size).toBe(1)
	fetchSpy.mockResolvedValueOnce(
		Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
	)
	await callback({})
	expect(contexts.size).toBe(0)
}

import { expect } from 'bun:test'

import { ACCESS_HEADER, accessFor } from './engine-backend-test-harness'
import { playbackFactory, sabrEngine } from './engine-sabr-test-harness'

export async function sabrTicketRecovery(): Promise<void> {
	const now = Math.floor(Date.now() / 1000)
	const old = accessFor('abcdefghijk', now + 800)
	const renewed = accessFor('abcdefghijk', now + 900)
	const { backend, callback } = await sabrEngine(false, playbackFactory.build(), old)
	const sent: (string | null)[] = []

	backend.reloadSabr.mockImplementation(async () => {
		sent.push(backend.headers()[ACCESS_HEADER] ?? null)

		return sent.length === 1
			? new Response('', { status: 401 })
			: Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' })
	})
	backend.renewAccess.mockImplementationOnce(async () => ({
		hold: () => {
			backend.hold(renewed)
		},
	}))

	await callback({})

	expect(sent).toEqual([`${old.expiresAt}`, `${renewed.expiresAt}`])
	expect(backend.renewAccess).toHaveBeenCalledTimes(1)
	expect(backend.access()).toBe(renewed)
}

export async function sabrReloadFailure(): Promise<void> {
	const { backend, sabr, callback } = await sabrEngine()
	const contexts = new Map([[1, 'context']])
	Reflect.set(sabr, 'sabrContexts', contexts)
	backend.reloadSabr.mockResolvedValueOnce(new Response('', { status: 500 }))
	const failed = await Promise.allSettled([callback({}), callback({})])
	expect(failed.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
	expect(contexts.size).toBe(1)
	backend.reloadSabr.mockResolvedValueOnce(
		Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
	)
	await callback({})
	expect(contexts.size).toBe(0)
}

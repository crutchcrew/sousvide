import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { requestPreview } from './import-requests'

const PREVIEW = JSON.stringify({
	format: 'OPML',
	counts: { subscriptions: 1, playlists: 0, history: 0 },
	errors: [],
})

function answer(body: string, status = 200): Response {
	return new Response(body, { status, headers: { 'Content-Type': 'application/json' } })
}

const BUSY = JSON.stringify({
	error: { code: 'IMPORT_IN_PROGRESS', message: 'An import is running' },
})

describe('requestPreview', () => {
	/* The call signature of `fetch` alone: a replacement answering it need not provide `fetch.preconnect`. */
	let upstream: Mock<(...request: Parameters<typeof fetch>) => ReturnType<typeof fetch>>

	beforeEach(() => {
		upstream = spyOn(globalThis, 'fetch')
	})

	afterEach(() => {
		upstream.mockRestore()
	})

	it('returns what the server found', async () => {
		upstream.mockResolvedValue(answer(PREVIEW))

		const outcome = await requestPreview(new Blob(['x']), new AbortController().signal)

		expect(outcome).toMatchObject({ kind: 'found', preview: { format: 'OPML' } })
	})

	it('tells an unrecognized format from a failure', async () => {
		const unknown = JSON.stringify({ error: { code: 'UNRECOGNIZED_FORMAT', message: 'x' } })
		upstream.mockResolvedValueOnce(answer(unknown, 422))
		upstream.mockResolvedValueOnce(
			answer('{"error":{"code":"INVALID_TAKEOUT","message":"Broken ZIP"}}', 400),
		)

		const first = await requestPreview(new Blob(['x']), new AbortController().signal)
		const second = await requestPreview(new Blob(['x']), new AbortController().signal)

		expect(first).toEqual({ kind: 'unrecognized' })
		expect(second).toEqual({ kind: 'failed', message: 'Broken ZIP' })
	})

	describe('cancelling', () => {
		it('reports a cancelled read when the request is aborted while it is in flight', async () => {
			const controller = new AbortController()

			// A server that does not answer until the request is aborted, as the browser's fetch would.
			upstream.mockImplementation(async (_url, init) => {
				await new Promise((resolve) => {
					init?.signal?.addEventListener('abort', resolve)
				})
				init?.signal?.throwIfAborted()

				return answer(PREVIEW)
			})

			const pending = requestPreview(new Blob(['x']), controller.signal)
			controller.abort()

			expect(await pending).toEqual({ kind: 'cancelled' })
			expect(upstream.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
		})

		it('reports a failure, not a cancel, when the network fails without an abort', async () => {
			upstream.mockRejectedValue(new TypeError('network'))

			const outcome = await requestPreview(new Blob(['x']), new AbortController().signal)

			expect(outcome).toMatchObject({ kind: 'failed' })
		})

		it('passes a busy answer on as it is, since the server decides what replaces what', async () => {
			upstream.mockResolvedValue(answer(BUSY, 409))

			const outcome = await requestPreview(new Blob(['x']), new AbortController().signal)

			expect(outcome).toEqual({ kind: 'failed', message: 'An import is running' })
			expect(upstream).toHaveBeenCalledTimes(1)
		})
	})
})

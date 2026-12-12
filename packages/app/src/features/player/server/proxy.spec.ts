import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import type { APIContext } from 'astro'
import { SabrError } from 'googlevideo/protos'

import { TICKET_HEADER } from '#/lib/ticket'
import { TICKET_TTL_SECONDS } from '#/server/auth/tickets'
import { tickets } from '#/server/auth/token-service'
import { LIMITS } from '#/server/limits'
import * as policy from '#/server/policy'
import * as upstream from '#/server/upstream-fetch'
import type { User } from '#/server/user'
import { userFactory } from '#tests/factories/user'

import { proxy, relay } from './proxy'

const ORIGIN = 'http://localhost'

const PATH = '/player/proxy/videoplayback'

let addressCount = 0

function freshAddress(): string {
	addressCount += 1

	return `172.${Math.floor(addressCount / 250)}.${addressCount % 250}.9`
}

function context(
	address: string,
	headers: Record<string, string>,
	user: User | null = null,
): APIContext {
	const request = new Request(`${ORIGIN}${PATH}?__host=rr1.googlevideo.com&itag=18`, {
		headers: { origin: ORIGIN, ...headers },
	})

	const stub = {
		request,
		url: new URL(request.url),
		params: { path: 'videoplayback' },
		locals: { user },
		clientAddress: address,
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- the partial stub holds the request, params, user, and address that these handlers use; APIContext requires unrelated Astro runtime members
	return stub as unknown as APIContext
}

/** An upstream response that is fresh on every call. */
async function upstreamOk(): Promise<Response> {
	await Promise.resolve()

	return new Response('bytes', { status: 200 })
}

async function drained(response: Response): Promise<number> {
	await response.text()

	return response.status
}

async function sequentially(count: number, send: () => Promise<number>): Promise<number[]> {
	if (count === 0) {
		return []
	}

	const first = await send()
	const rest = await sequentially(count - 1, send)

	return [first, ...rest]
}

describe('player proxy server', () => {
	afterEach(() => {
		spyOn(policy, 'isPublicMode').mockRestore()
		spyOn(policy, 'needsSignIn').mockRestore()
		spyOn(upstream, 'upstreamFetch').mockRestore()
		spyOn(Date, 'now').mockRestore()
	})

	describe('the player proxy', () => {
		beforeEach(() => {
			spyOn(policy, 'isPublicMode').mockReturnValue(true)
			spyOn(policy, 'needsSignIn').mockReturnValue(false)
		})

		it('never forwards the ticket upstream and sandboxes the response', async () => {
			const upstreamCall = spyOn(upstream, 'upstreamFetch').mockImplementation(upstreamOk)
			const address = freshAddress()
			const ticket = tickets.signTicket('DLOQOUWmRpI', address)

			const response = await proxy(
				context(address, { [TICKET_HEADER]: ticket, range: 'bytes=0-9', cookie: 'secret=1' }),
			)

			expect(await drained(response)).toBe(200)
			expect(upstreamCall).toHaveBeenCalledTimes(1)
			const sent = new Headers(upstreamCall.mock.lastCall?.[1].headers)
			expect(sent.has(TICKET_HEADER)).toBe(false)
			expect(sent.has('cookie')).toBe(false)
			expect(sent.get('range')).toBe('bytes=0-9')
			expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
			expect(response.headers.get('x-content-type-options')).toBe('nosniff')
		})

		it('answers 401 to an anonymous request without a valid ticket for this client', async () => {
			const address = freshAddress()
			const none = await proxy(context(address, {}))
			expect(none.status).toBe(401)
			const foreign = tickets.signTicket('DLOQOUWmRpI', freshAddress())
			const wrongClient = await proxy(context(address, { [TICKET_HEADER]: foreign }))
			expect(wrongClient.status).toBe(401)
		})

		it('answers 401 to an expired ticket', async () => {
			const upstreamCall = spyOn(upstream, 'upstreamFetch').mockImplementation(upstreamOk)
			const address = freshAddress()
			const ticket = tickets.signTicket('DLOQOUWmRpI', address)
			spyOn(Date, 'now').mockReturnValue(Date.now() + (TICKET_TTL_SECONDS + 1) * 1000)

			const response = await proxy(context(address, { [TICKET_HEADER]: ticket }))
			expect(await drained(response)).toBe(401)
			expect(upstreamCall).not.toHaveBeenCalled()
		})

		it('charges the proxy bucket for invalid signatures before refusing', async () => {
			const address = freshAddress()
			const valid = tickets.signTicket('DLOQOUWmRpI', address)
			const invalid = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`
			const headers = { [TICKET_HEADER]: invalid }

			const statuses = await sequentially(LIMITS.proxyRequests.capacity, async () => {
				const response = await proxy(context(address, headers))

				return drained(response)
			})

			expect(statuses.every((status) => status === 401)).toBe(true)
			const limited = await proxy(context(address, headers))
			expect(limited.status).toBe(429)
		})

		it('lets a signed-in user through without a ticket', async () => {
			spyOn(upstream, 'upstreamFetch').mockImplementation(upstreamOk)
			const response = await proxy(context(freshAddress(), {}, userFactory.build()))
			expect(await drained(response)).toBe(200)
		})

		it('has its own request bucket per client', async () => {
			spyOn(upstream, 'upstreamFetch').mockImplementation(upstreamOk)
			const address = freshAddress()
			const headers = { [TICKET_HEADER]: tickets.signTicket('DLOQOUWmRpI', address) }

			// One after another: the stream cap would refuse concurrent downloads.
			const statuses = await sequentially(LIMITS.proxyRequests.capacity, async () => {
				const response = await proxy(context(address, headers))
				const status = await drained(response)

				return status
			})

			expect(statuses.every((status) => status === 200)).toBe(true)
			const limited = await proxy(context(address, headers))
			expect(limited.status).toBe(429)
			expect(limited.headers.get('retry-after')).not.toBeNull()
			const other = await proxy(context(freshAddress(), {}))
			expect(other.status).toBe(401)
		})
	})

	describe('proxy diagnostics', () => {
		it.each([false, true])(
			'passes SABR_ERROR bytes through unchanged even if decoding fails (%s)',
			async (malformed) => {
				const encoded = malformed
					? new Uint8Array([255])
					: SabrError.encode({ type: 'sabr.malformed_config', code: 2 }).finish()

				const payload = new Uint8Array([44, encoded.length, ...encoded])
				const chunks = [payload.subarray(0, 1), payload.subarray(1, 5), payload.subarray(5)]
				spyOn(upstream, 'upstreamFetch').mockResolvedValue(
					new Response(
						new ReadableStream({
							start(controller) {
								for (const chunk of chunks) {
									controller.enqueue(chunk)
								}

								controller.close()
							},
						}),
					),
				)

				const log = spyOn(invariant, 'log').mockImplementation(() => {
					/* Capture diagnostics. */
				})

				try {
					const target = new URL('https://rr1.googlevideo.com/videoplayback?rn=9&pot=secret')

					const response = await relay(
						new Request(`${ORIGIN}${PATH}`, { method: 'POST' }),
						target,
						new Headers(),
						new Uint8Array(),
						null,
						'user:sabr-error-test',
					)

					expect(log).not.toHaveBeenCalled()
					expect(new Uint8Array(await response.arrayBuffer())).toEqual(payload)
					expect(log).toHaveBeenCalledTimes(1)
					expect(JSON.parse(String(log.mock.calls[0]?.[1] ?? '{}'))).toMatchObject({
						rn: 9,
						status: 200,
						bytes: payload.length,
						parts: { 44: 1 },
						scannerError: malformed,
					})
					expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
				} finally {
					log.mockRestore()
				}
			},
		)

		it.each([
			[new DOMException('secret URL', 'TimeoutError'), 'timeout'],
			[Object.assign(new Error('secret URL'), { code: 'ECONNRESET' }), 'reset'],
			[new DOMException('secret URL', 'AbortError'), 'abort'],
		])('logs safe upstream failures and releases the stream slot', async (error, code) => {
			spyOn(upstream, 'upstreamFetch').mockRejectedValue(error)

			const log = spyOn(invariant, 'log').mockImplementation(() => {
				/* Capture diagnostics. */
			})

			let released = false

			try {
				const response = await relay(
					new Request(`${ORIGIN}${PATH}`),
					new URL('https://rr1.googlevideo.com/videoplayback?rn=12&pot=secret'),
					new Headers(),
					undefined,
					() => {
						released = true
					},
					'user:upstream-error-test',
				)

				expect({ status: response.status, released }).toEqual({ status: 502, released: true })
				expect(log).toHaveBeenCalledTimes(1)
				expect(JSON.parse(String(log.mock.calls[0]?.[1] ?? '{}'))).toMatchObject({
					status: 502,
					path: 'videoplayback',
					rn: 12,
					code,
				})
				expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
			} finally {
				log.mockRestore()
			}
		})
	})

	describe('upstream status diagnostics', () => {
		it('logs upstream non-2xx with only the path and request number', async () => {
			spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response('denied', { status: 403 }))

			const log = spyOn(invariant, 'log').mockImplementation(() => {
				/* Capture diagnostics. */
			})

			try {
				const response = await relay(
					new Request(`${ORIGIN}${PATH}`),
					new URL('https://rr1.googlevideo.com/videoplayback?rn=3&pot=secret'),
					new Headers(),
					undefined,
					null,
					'user:upstream-status-test',
				)

				expect(await drained(response)).toBe(403)
				expect(log).toHaveBeenCalledTimes(1)
				expect(JSON.parse(String(log.mock.calls[0]?.[1] ?? '{}'))).toMatchObject({
					status: 403,
					path: 'videoplayback',
					rn: 3,
				})
			} finally {
				log.mockRestore()
			}
		})
	})
})

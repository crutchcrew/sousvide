import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { checkCsrf } from '#/server/csrf'
import { userFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'

import { POST } from './diagnostics'

function batch() {
	return {
		sessionId: crypto.randomUUID(),
		videoId: 'abcdefghijk',
		protocol: 'sabr',
		userAgent: 'Test browser',
		events: [
			{ t: 1, type: 'waiting' },
			{ t: 2, type: 'stall-start', currentTime: 10 },
		],
	}
}

describe('POST /player/diagnostics', () => {
	const handler = POST

	describeAuthz([{ method: 'POST', path: '/player/diagnostics', handler: POST }])

	let info: Mock<typeof invariant.log>

	beforeAll(() => {
		info = spyOn(invariant, 'log').mockImplementation(() => {
			// Capture diagnostics without printing them in test output.
		})
	})

	afterEach(() => info.mockClear())

	afterAll(() => {
		info.mockRestore()
	})

	async function post(body: string, optedIn = true) {
		const user = userFactory.build({ preferences: { playbackDiagnostics: optedIn } })

		const request = new Request('http://localhost/player/diagnostics', {
			method: 'POST',
			headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
			body,
		})

		const response = await handler({ request, params: {}, locals: { user } })

		return response
	}

	describe('playback diagnostics', () => {
		it('rejects uploads while opted out', async () => {
			const response = await post(JSON.stringify(batch()), false)

			expect(response.status).toBe(403)
			expect(info).not.toHaveBeenCalled()
		})

		it('logs one bounded event per line with session and user context', async () => {
			const payload = batch()
			const response = await post(JSON.stringify(payload))

			expect(response.status).toBe(200)
			expect(await response.json()).toEqual({ accepted: 2 })

			expect(info).toHaveBeenCalledTimes(2)

			for (const [index, event] of payload.events.entries()) {
				expect(info).toHaveBeenNthCalledWith(
					index + 1,
					'[playback-diag]',
					expect.stringContaining(JSON.stringify(event).slice(1, -1)),
				)
			}
		})

		it('accepts buffered range tuples and seen itags', async () => {
			const response = await post(
				JSON.stringify({
					...batch(),
					events: [
						{
							t: 1,
							type: 'sabr-request',
							buffered: [
								[0, 1],
								[2, 3],
							],
							seenItags: [140, 251],
						},
					],
				}),
			)

			expect(response.status).toBe(200)
		})

		it('caps a streamed body without a content-length header', async () => {
			const response = await post(' '.repeat(64 * 1024 + 1))

			expect(response.status).toBe(413)
			expect(info).not.toHaveBeenCalled()
		})

		it.each([
			'{',
			JSON.stringify({ ...batch(), events: [{ t: 1, type: 'unknown' }] }),
			JSON.stringify({
				...batch(),
				events: Array.from({ length: 501 }, () => ({ t: 1, type: 'retry' })),
			}),
			JSON.stringify({
				...batch(),
				events: [{ t: 1, type: 'retry', url: 'https://example.com/?pot=secret' }],
			}),
			JSON.stringify({ ...batch(), events: [{ t: 1, type: 'shaka-error', data: ['secret'] }] }),
			...[[[1]], [[1, 2, 3]], Array.from({ length: 101 }, () => [0, 1])].map((buffered) =>
				JSON.stringify({ ...batch(), events: [{ t: 1, type: 'waiting', buffered }] }),
			),
			JSON.stringify({
				...batch(),
				events: [{ t: 1, type: 'sabr-request', seenItags: Array.from({ length: 11 }, () => 140) }],
			}),
			JSON.stringify({
				...batch(),
				events: [{ t: 1, type: 'sabr-request', message: 'cookie=secret' }],
			}),
		])('rejects invalid or unapproved event data', async (body) => {
			const response = await post(body)

			expect(response.status).toBe(400)
			expect(info).not.toHaveBeenCalled()
		})

		it('throttles batches per user', async () => {
			const user = userFactory.build({ preferences: { playbackDiagnostics: true } })
			const statuses: number[] = []

			for (let index = 0; index < 11; index += 1) {
				const request = new Request('http://localhost/player/diagnostics', {
					method: 'POST',
					body: JSON.stringify(batch()),
				})

				// oxlint-disable-next-line eslint/no-await-in-loop -- Sequential requests exercise token depletion.
				const response = await handler({ request, params: {}, locals: { user } })
				statuses.push(response.status)
			}

			const allowed = Array.from({ length: 10 }, () => 200)

			expect(statuses).toEqual([...allowed, 429])
		})

		it('the origin gate accepts a same-origin JSON beacon', () => {
			const body = new Blob([JSON.stringify(batch())], { type: 'application/json' })

			const request = new Request('http://localhost/player/diagnostics', {
				method: 'POST',
				headers: { Origin: 'http://localhost', 'Sec-Fetch-Site': 'same-origin' },
				body,
			})

			expect(checkCsrf(request, 'http://localhost')).toBeNull()
		})
	})
})

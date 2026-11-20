import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'
import { errorBody, pairingBody } from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'

import { pairings } from '../../../../server/auth/pairings'
import { LIMITS } from '../../../../server/limits'
import type { User } from '../../../../server/user'
import { GET, PATCH } from './[code]'

const livingRoomTv = {
	client: 'tvos',
	deviceName: 'Living room Apple TV',
	appVersion: null,
} as const

async function lookUp(
	code: string,
	user: User | null,
	clientAddress = '192.0.2.50',
): Promise<Response> {
	const request = new Request(`http://localhost/api/auth/pairings/${code}`)

	// oxlint-disable-next-line eslint/new-cap
	const response = await GET(
		apiContextStub(request, { params: { code }, locals: { user }, clientAddress }),
	)

	return response
}

/* The code bucket also counts per address, so each decision comes from its own unless a test names one. */
let addresses = 0

interface Decision {
	/** The JSON body; an approval when left out. */
	body?: object
	clientAddress?: string
}

async function decide(code: string, user: User | null, decision: Decision = {}): Promise<Response> {
	addresses += 1

	const request = new Request(`http://localhost/api/auth/pairings/${code}`, {
		method: 'PATCH',
		body: JSON.stringify(decision.body ?? { status: 'approved' }),
	})

	// oxlint-disable-next-line eslint/new-cap
	const response = await PATCH(
		apiContextStub(request, {
			params: { code },
			locals: { user },
			clientAddress: decision.clientAddress ?? `198.51.100.${addresses}`,
		}),
	)

	return response
}

describe('/api/auth/pairings/:userCode', () => {
	describe('GET /api/auth/pairings/:userCode', () => {
		it('answers the TV and marks the code opened', async () => {
			const started = pairings.start(livingRoomTv)
			const response = await lookUp(started?.userCode ?? '', userFactory.build())

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(await pairingBody(response)).toMatchObject({
				userCode: started?.userCode ?? '',
				client: 'tvos',
				deviceName: 'Living room Apple TV',
				appVersion: null,
				expiresAt: started?.expiresAt.toISOString() ?? '',
				status: 'opened',
			})
		})

		it.each(['BCDF-GHJK', 'not-a-code'])('answers 404 for the unknown code %p', async (code) => {
			const response = await lookUp(code, userFactory.build())

			expect(response.status).toBe(404)
			expect(await errorBody(response)).toMatchObject({ error: { code: 'NOT_FOUND' } })
		})

		it('answers 401 to a signed-out caller', async () => {
			const started = pairings.start(livingRoomTv)
			const response = await lookUp(started?.userCode ?? '', null)

			expect(response.status).toBe(401)
		})

		it('answers 429 with Retry-After once a user has tried too many codes, from any address', async () => {
			const bob = userFactory.build()

			for (let index = 0; index < LIMITS.pairingCode.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				await lookUp('BCDF-GHJK', bob, `192.0.2.${60 + index}`)
			}

			const response = await lookUp('BCDF-GHJK', bob, '192.0.2.59')

			expect(response.status).toBe(429)
			expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
		})

		it('answers 429 once an address has tried too many codes, for any user', async () => {
			for (let index = 0; index < LIMITS.pairingCode.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				await lookUp('BCDF-GHJK', userFactory.build(), '192.0.2.80')
			}

			const response = await lookUp('BCDF-GHJK', userFactory.build(), '192.0.2.80')

			expect(response.status).toBe(429)
		})
	})

	describe('PATCH /api/auth/pairings/:userCode', () => {
		it('approved: answers 204, uncached, and hands the TV a session for the caller on its next poll', async () => {
			const alice = userFactory.build()
			const started = pairings.start(livingRoomTv)
			const response = await decide(started?.userCode ?? '', alice)

			expect([response.status, response.headers.get('Cache-Control')]).toEqual([204, 'no-store'])
			expect(pairings.poll(started?.deviceCode ?? '')).toMatchObject({
				status: 'approved',
				userId: alice.id,
			})
		})

		it('denied: answers 204 and tells the TV on its next poll', async () => {
			const started = pairings.start(livingRoomTv)

			const response = await decide(started?.userCode ?? '', userFactory.build(), {
				body: { status: 'denied' },
			})

			expect(response.status).toBe(204)
			expect(pairings.poll(started?.deviceCode ?? '')).toEqual({ status: 'denied' })
		})

		it('answers 204 again when the same user repeats their decision', async () => {
			const alice = userFactory.build()
			const started = pairings.start(livingRoomTv)
			await decide(started?.userCode ?? '', alice)

			const answer = await decide(started?.userCode ?? '', alice)

			expect(answer.status).toBe(204)
		})

		it('answers 409 PAIRING_DECIDED when another user already approved it', async () => {
			const started = pairings.start(livingRoomTv)
			await decide(started?.userCode ?? '', userFactory.build())
			const response = await decide(started?.userCode ?? '', userFactory.build())

			expect(response.status).toBe(409)
			expect(await errorBody(response)).toMatchObject({ error: { code: 'PAIRING_DECIDED' } })
		})

		it('answers 409 PAIRING_DECIDED when the caller changes a decision already made', async () => {
			const alice = userFactory.build()
			const started = pairings.start(livingRoomTv)
			await decide(started?.userCode ?? '', alice)
			const response = await decide(started?.userCode ?? '', alice, { body: { status: 'denied' } })

			expect(response.status).toBe(409)
			expect(pairings.poll(started?.deviceCode ?? '')).toMatchObject({ status: 'approved' })
		})

		it.each([{ status: 'pending' }, { status: 'approve' }, {}])(
			'answers 400 INVALID_BODY for the body %j and decides nothing',
			async (body) => {
				const started = pairings.start(livingRoomTv)
				const response = await decide(started?.userCode ?? '', userFactory.build(), { body })

				expect(response.status).toBe(400)
				expect(await errorBody(response)).toMatchObject({ error: { code: 'INVALID_BODY' } })
				expect(pairings.poll(started?.deviceCode ?? '')).toEqual({ status: 'pending' })
			},
		)

		it('answers 404 for a wrong code', async () => {
			const response = await decide('BCDF-GHJK', userFactory.build())

			expect(response.status).toBe(404)
			expect(await errorBody(response)).toMatchObject({ error: { code: 'NOT_FOUND' } })
		})

		it('answers 401 to a signed-out caller and decides nothing', async () => {
			const started = pairings.start(livingRoomTv)

			const answer = await decide(started?.userCode ?? '', null)

			expect(answer.status).toBe(401)
			expect(pairings.poll(started?.deviceCode ?? '')).toEqual({ status: 'pending' })
		})

		it('shares the code bucket with the lookup: 429 once a user has tried too many codes', async () => {
			const carol = userFactory.build()

			for (let index = 0; index < LIMITS.pairingCode.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				await lookUp('BCDF-GHJK', carol, `192.0.2.${100 + index}`)
			}

			const response = await decide('BCDF-GHJK', carol, { clientAddress: '192.0.2.99' })

			expect([response.status, response.headers.get('Cache-Control')]).toEqual([429, 'no-store'])
		})
	})
})

import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { errorBody, pairingStatusBody } from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'

import { PAIRING_TTL_MS, pairings } from '../../../../server/auth/pairings'
import { db } from '../../../../server/db'
import { POST } from './token'

const livingRoomTv = {
	client: 'tvos',
	deviceName: 'Living room Apple TV',
	appVersion: null,
} as const

interface TokenRequest {
	deviceCode?: string | number
}

async function poll(body: TokenRequest): Promise<Response> {
	const request = new Request('http://localhost/api/auth/pairings/token', {
		method: 'POST',
		body: JSON.stringify(body),
	})

	// oxlint-disable-next-line eslint/new-cap
	const response = await POST(apiContextStub(request))

	return response
}

function startedPairing() {
	const started = pairings.start(livingRoomTv)

	if (started === null) {
		throw new Error('The pairing store is full')
	}

	return started
}

describe('POST /api/auth/pairings/token', () => {
	afterEach(() => {
		setSystemTime()
	})

	it('answers 200 pending while nobody has opened the code', async () => {
		const { deviceCode } = startedPairing()
		const response = await poll({ deviceCode })

		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(await pairingStatusBody(response)).toEqual({ status: 'pending' })
	})

	it('answers 429 SLOW_DOWN with Retry-After to a TV that polls faster than the interval', async () => {
		const { deviceCode } = startedPairing()
		await poll({ deviceCode })
		const response = await poll({ deviceCode })

		expect(response.status).toBe(429)
		expect(response.headers.get('Retry-After')).toBe('5')
		expect(await errorBody(response)).toMatchObject({ error: { code: 'SLOW_DOWN' } })
	})

	it('answers 403 PAIRING_DENIED once after "Not me", then 410', async () => {
		const { deviceCode, userCode } = startedPairing()
		pairings.decide(userCode, 'alice', 'deny')
		const denied = await poll({ deviceCode })

		expect(denied.status).toBe(403)
		expect(await errorBody(denied)).toMatchObject({ error: { code: 'PAIRING_DENIED' } })

		setSystemTime(Date.now() + 5000)
		const after = await poll({ deviceCode })

		expect(after.status).toBe(410)
	})

	it('answers 410 PAIRING_EXPIRED once the ten minutes are up', async () => {
		const { deviceCode } = startedPairing()
		setSystemTime(Date.now() + PAIRING_TTL_MS)
		const response = await poll({ deviceCode })

		expect(response.status).toBe(410)
		expect(await errorBody(response)).toMatchObject({ error: { code: 'PAIRING_EXPIRED' } })
	})

	it('answers 410 for a device code it never issued', async () => {
		const response = await poll({ deviceCode: 'A'.repeat(43) })

		expect(response.status).toBe(410)
		expect(await errorBody(response)).toMatchObject({ error: { code: 'PAIRING_EXPIRED' } })
	})

	it('answers 410 when the approving account was deleted before the TV polled', async () => {
		const { deviceCode, userCode } = startedPairing()
		pairings.decide(userCode, 'no-such-user', 'approve')
		const response = await poll({ deviceCode })

		expect(response.status).toBe(410)
	})

	it('opens the session for the approving user', async () => {
		const alice = await userRowFactory.transient({ db }).create({
			id: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
			// The shared database outlives this file, so no other spec may have made this username.
			username: `alice-${crypto.randomUUID()}`,
		})

		const { deviceCode, userCode } = startedPairing()

		pairings.decide(userCode, alice.id, 'approve')
		const response = await poll({ deviceCode })

		expect(response.status).toBe(201)
	})

	it.each([
		['no device code', {}],
		['an empty device code', { deviceCode: '' }],
		['a device code that is not a string', { deviceCode: 42 }],
	])('answers 400 for %s', async (_case, body) => {
		const response = await poll(body)

		expect(response.status).toBe(400)
		expect(await errorBody(response)).toMatchObject({ error: { code: 'INVALID_BODY' } })
	})
})

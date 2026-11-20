import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import {
	appSessionBody,
	errorBody,
	pairingBody,
	pairingStartBody,
	pairingStatusBody,
	sessionListBody,
} from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'

import { tokenService } from '../../../server/auth/token-service'
import { db } from '../../../server/db'
import { LIMITS } from '../../../server/limits'
import { anonymousDenial } from '../../../server/policy'
import { toUser, type User } from '../../../server/user'
import * as pairingRoute from './pairings/[code]'
import { POST } from './pairings/index'
import * as tokenRoute from './pairings/token'
import * as sessionsRoute from './sessions/index'

const lookUpPairing = pairingRoute.GET

const decidePairing = pairingRoute.PATCH

const pollPairing = tokenRoute.POST

const listSessions = sessionsRoute.GET

interface PairingRequest {
	client?: string
	deviceName?: string
	appVersion?: string
}

const livingRoomTv = { client: 'tvos', deviceName: 'Living room Apple TV', appVersion: '1.0' }

async function startPairing(body: PairingRequest, clientAddress = '192.0.2.40'): Promise<Response> {
	const request = new Request('http://localhost/api/auth/pairings', {
		method: 'POST',
		body: JSON.stringify(body),
	})

	// oxlint-disable-next-line eslint/new-cap
	const response = await POST(apiContextStub(request, { clientAddress }))

	return response
}

async function poll(deviceCode: string): Promise<Response> {
	const request = new Request('http://localhost/api/auth/pairings/token', {
		method: 'POST',
		headers: { 'User-Agent': 'sousvide-tvos/1.0 (1)' },
		body: JSON.stringify({ deviceCode }),
	})

	const response = await pollPairing(apiContextStub(request))

	return response
}

function asUser(user: User, code: string, decision?: { status: 'approved' | 'denied' }) {
	const request = new Request(`http://localhost/api/auth/pairings/${code}`, {
		method: decision === undefined ? 'GET' : 'PATCH',
		body: decision === undefined ? undefined : JSON.stringify(decision),
	})

	return apiContextStub(request, {
		params: { code },
		locals: { user },
		clientAddress: '192.0.2.41',
	})
}

describe('POST /api/auth/pairings', () => {
	afterEach(() => {
		setSystemTime()
	})

	it('answers a code to show, the URLs to open and the polling interval', async () => {
		const response = await startPairing(livingRoomTv)
		const body = await pairingStartBody(response)

		expect(response.status).toBe(201)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(body).toMatchObject({
			verificationUrl: 'http://localhost/pair',
			verificationUrlComplete: `http://localhost/pair?code=${body.userCode}`,
			expiresIn: 600,
			interval: 5,
		})
		expect(body.userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/u)
		expect(Date.parse(body.expiresAt) - Date.now()).toBeWithin(599_000, 600_001)
	})

	it.each([
		['another client', { ...livingRoomTv, client: 'ios' }],
		['no device name', { client: 'tvos' }],
		['an empty device name', { ...livingRoomTv, deviceName: '' }],
		['a device name over 64 characters', { ...livingRoomTv, deviceName: 'a'.repeat(65) }],
		['a device name of control characters only', { ...livingRoomTv, deviceName: '\u200B\n' }],
		['an app version over 32 characters', { ...livingRoomTv, appVersion: '1'.repeat(33) }],
	])('answers 400 for %s', async (_case, body) => {
		const response = await startPairing(body)

		expect(response.status).toBe(400)
		expect(await errorBody(response)).toMatchObject({ error: { code: 'INVALID_BODY' } })
	})

	it('answers 429 with Retry-After once an address has asked for too many codes', async () => {
		const address = '192.0.2.42'

		const burst: number[] = []

		for (let index = 0; index < LIMITS.pairing.capacity; index += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
			const response = await startPairing(livingRoomTv, address)

			burst.push(response.status)
		}

		const limited = await startPairing(livingRoomTv, address)
		const elsewhere = await startPairing(livingRoomTv, '192.0.2.43')

		expect(burst).toEqual(Array.from({ length: LIMITS.pairing.capacity }, () => 201))
		expect(limited.status).toBe(429)
		expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
		expect(elsewhere.status).toBe(201)
	})

	describe('on a private instance', () => {
		it.each(['/api/auth/pairings', '/api/auth/pairings/token'])(
			'lets a TV that is not signed in reach %s',
			(path) => {
				const url = new URL(`http://localhost${path}`)
				const request = new Request(url, { method: 'POST' })

				expect(anonymousDenial({ request, url, user: null, publicMode: false })).toBeNull()
			},
		)

		it.each([
			['GET', '/api/auth/pairings/KDBW-TXRM'],
			['PATCH', '/api/auth/pairings/KDBW-TXRM'],
		])('answers an anonymous %s %s with 401', (method, path) => {
			const url = new URL(`http://localhost${path}`)
			const request = new Request(url, { method })

			expect(anonymousDenial({ request, url, user: null, publicMode: false })?.status).toBe(401)
		})
	})

	describe('the whole flow', () => {
		it('goes from pending to opened to approved, and signs the TV in once', async () => {
			const alice = toUser(
				await userRowFactory.transient({ db }).create({
					id: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
					// The shared database outlives this file, so no other spec may have made this username.
					username: `alice-${crypto.randomUUID()}`,
					displayName: 'Alice',
				}),
			)

			// A name with a direction override and a line break is stored and shown without them.
			const started = await pairingStartBody(
				await startPairing({ ...livingRoomTv, deviceName: 'Living room\u202E Apple TV\n' }),
			)

			const typed = started.userCode.toLowerCase().replace('-', '')
			let time = Date.now()

			expect(await pairingStatusBody(await poll(started.deviceCode))).toEqual({ status: 'pending' })

			const opened = await lookUpPairing(asUser(alice, typed))

			expect(opened.status).toBe(200)
			expect(await pairingBody(opened)).toMatchObject({
				userCode: started.userCode,
				client: 'tvos',
				deviceName: 'Living room Apple TV',
				appVersion: '1.0',
				expiresAt: started.expiresAt,
				status: 'opened',
			})

			time += 5000
			setSystemTime(time)
			expect(await pairingStatusBody(await poll(started.deviceCode))).toEqual({ status: 'opened' })

			const approved = await decidePairing(asUser(alice, started.userCode, { status: 'approved' }))

			expect(approved.status).toBe(204)

			time += 5000
			setSystemTime(time)
			const signedIn = await poll(started.deviceCode)
			const session = await appSessionBody(signedIn)

			expect(signedIn.status).toBe(201)
			expect(signedIn.headers.get('Cache-Control')).toBe('no-store')
			expect(session.user).toMatchObject({ id: alice.id, username: alice.username })
			expect(await tokenService.verifyAccess(session.accessToken)).toEqual({
				sub: alice.id,
				sid: session.session.id,
			})

			const listContext = apiContextStub(new Request('http://localhost/api/auth/sessions'), {
				locals: { user: alice, sessionId: session.session.id },
			})

			const list = await sessionListBody(await listSessions(listContext))

			expect(list.sessions).toMatchObject([
				{
					id: session.session.id,
					client: 'tvos',
					deviceName: 'Living room Apple TV',
					current: true,
				},
			])

			time += 5000
			setSystemTime(time)
			const again = await poll(started.deviceCode)

			expect(again.status).toBe(410)
			expect(await errorBody(again)).toMatchObject({ error: { code: 'PAIRING_EXPIRED' } })
			expect(tokenService.listSessions(alice.id)).toHaveLength(1)
		})
	})
})

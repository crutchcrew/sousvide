import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { LIMITS } from '../limits'
import { anonymousDenial } from '../policy'
import type { User } from '../user'
import { appLink, pairPage, type PairPageResult } from './pair-page'
import { pairings } from './pairings'

const livingRoomTv = {
	client: 'tvos',
	deviceName: 'Living room Apple TV',
	appVersion: null,
} as const

const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'

const MAC =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15'

const ANDROID =
	'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Mobile Safari/537.36'

async function show(
	path: string,
	user: User | null,
	clientAddress = '192.0.2.120',
): Promise<PairPageResult> {
	const url = new URL(`http://localhost${path}`)
	const request = new Request(url, { headers: { 'User-Agent': ANDROID } })

	const result = await pairPage({ request, url, user, clientAddress })

	return result
}

async function submit(
	form: Record<string, string>,
	user: User | null,
	clientAddress = '192.0.2.121',
): Promise<PairPageResult> {
	const url = new URL('http://localhost/pair')
	const request = new Request(url, { method: 'POST', body: new URLSearchParams(form) })

	const result = await pairPage({ request, url, user, clientAddress })

	return result
}

function requestFrom(userAgent: string) {
	return new Request('http://localhost/pair', { headers: { 'User-Agent': userAgent } })
}

function startedPairing() {
	const started = pairings.start(livingRoomTv)

	if (started === null) {
		throw new Error('The pairing store is full')
	}

	return started
}

describe('pairPage', () => {
	describe('signed out', () => {
		it('sends the visitor to sign-in and back to the code', async () => {
			expect(await show('/pair?code=KDBW-TXRM', null)).toEqual({
				redirect: '/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM',
				status: 302,
			})
		})

		it('is sent to sign-in and back by a private instance before the page runs', () => {
			const url = new URL('http://localhost/pair?code=KDBW-TXRM')

			const response = anonymousDenial({
				request: new Request(url),
				url,
				user: null,
				publicMode: false,
			})

			expect(response?.status).toBe(302)
			expect(response?.headers.get('Location')).toBe('/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM')
		})

		it('sends a form post to sign-in with a 303', async () => {
			expect(await submit({ code: 'KDBW-TXRM', decision: 'approve' }, null)).toEqual({
				redirect: '/signin?next=%2Fpair',
				status: 303,
			})
		})
	})

	describe('GET', () => {
		it('shows the code form when there is no code', async () => {
			expect(await show('/pair', userFactory.build())).toEqual({
				view: { kind: 'enter', code: '', message: null },
				status: 200,
			})
		})

		it('shows the code form again for something that cannot be a code', async () => {
			expect(await show('/pair?code=hello', userFactory.build())).toEqual({
				view: { kind: 'enter', code: 'hello', message: 'invalid' },
				status: 400,
			})
		})

		it('shows the TV to confirm and marks the code opened', async () => {
			const { userCode, deviceCode } = startedPairing()
			const typed = userCode.toLowerCase().replace('-', ' ')

			expect(await show(`/pair?code=${typed}`, userFactory.build())).toMatchObject({
				view: {
					kind: 'confirm',
					pairing: { userCode, deviceName: 'Living room Apple TV' },
					appLink: null,
				},
				status: 200,
			})
			expect(pairings.poll(deviceCode)).toEqual({ status: 'opened' })
		})

		it('says a code it does not know has expired', async () => {
			expect(await show('/pair?code=BCDF-GHJK', userFactory.build())).toEqual({
				view: { kind: 'expired' },
				status: 404,
			})
		})

		it.each(['approved', 'denied'] as const)('shows the %s result', async (result) => {
			expect(await show(`/pair?result=${result}`, userFactory.build())).toEqual({
				view: { kind: result },
				status: 200,
			})
		})

		it('stops a user who has tried too many codes', async () => {
			const bob = userFactory.build()

			for (let index = 0; index < LIMITS.pairingCode.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				await show('/pair?code=BCDF-GHJK', bob, `192.0.2.${130 + index}`)
			}

			expect(await show('/pair?code=BCDF-GHJK', bob)).toMatchObject({
				view: { kind: 'enter', message: 'limited' },
				status: 429,
			})
		})
	})

	describe('POST', () => {
		it('approves the code for the signed-in user and redirects to the result', async () => {
			const alice = userFactory.build()
			const { userCode, deviceCode } = startedPairing()

			expect(await submit({ code: userCode, decision: 'approve' }, alice)).toEqual({
				redirect: '/pair?result=approved',
				status: 303,
			})
			expect(pairings.poll(deviceCode)).toMatchObject({ status: 'approved', userId: alice.id })
		})

		it('denies the code on "Not me"', async () => {
			const { userCode, deviceCode } = startedPairing()

			expect(await submit({ code: userCode, decision: 'deny' }, userFactory.build())).toEqual({
				redirect: '/pair?result=denied',
				status: 303,
			})
			expect(pairings.poll(deviceCode)).toEqual({ status: 'denied' })
		})

		it('says the code has expired when it is gone', async () => {
			expect(await submit({ code: 'BCDF-GHJK', decision: 'approve' }, userFactory.build())).toEqual(
				{
					view: { kind: 'expired' },
					status: 404,
				},
			)
		})

		it('says the code was used when someone else decided it', async () => {
			const { userCode } = startedPairing()
			pairings.decide(userCode, 'alice', 'approve')

			expect(await submit({ code: userCode, decision: 'deny' }, userFactory.build())).toEqual({
				view: { kind: 'used' },
				status: 409,
			})
		})

		it('shows the code form for a post without a decision', async () => {
			expect(await submit({ code: 'BCDF-GHJK' }, userFactory.build())).toEqual({
				view: { kind: 'enter', code: '', message: 'invalid' },
				status: 400,
			})
		})
	})

	describe('appLink', () => {
		it('links an iPhone to the app with the instance origin and the code', () => {
			expect(appLink(requestFrom(IPHONE), 'KDBW-TXRM', 'https://sousvide.example')).toEqual({
				href: 'sousvide://pair?origin=https%3A%2F%2Fsousvide.example&code=KDBW-TXRM',
				touchOnly: false,
			})
		})

		it('leaves it to the touch screen on a Mac user agent, which iPadOS sends', () => {
			expect(appLink(requestFrom(MAC), 'KDBW-TXRM', null)).toEqual({
				href: 'sousvide://pair?origin=http%3A%2F%2Flocalhost&code=KDBW-TXRM',
				touchOnly: true,
			})
		})

		it('offers no app elsewhere', () => {
			expect(appLink(requestFrom(ANDROID), 'KDBW-TXRM', null)).toBeNull()
		})
	})
})

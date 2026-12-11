import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import type { APIContext } from 'astro'

import { TICKET_HEADER } from '#/lib/ticket'
import { TICKET_TTL_SECONDS } from '#/server/auth/tickets'
import { tickets } from '#/server/auth/token-service'
import { LIMITS } from '#/server/limits'
import * as policy from '#/server/policy'
import type { User } from '#/server/user'
import { userFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { license, sabrReload } from './routes'
import { playerRetryAfter } from './ticket-gate'

const VIDEO = 'DLOQOUWmRpI'

const OTHER_VIDEO = 'aaaaaaaaaaa'

const ORIGIN = 'http://localhost'

let addressCount = 0

/** A client address no other test has used, so the player bucket starts full. */
function freshAddress(): string {
	addressCount += 1

	return `10.${Math.floor(addressCount / 250)}.${addressCount % 250}.9`
}

interface Call {
	method?: string
	path: string
	params: Record<string, string>
	address: string
	ticket?: string | null
	user?: ReturnType<typeof userFactory.build> | null
	body?: string
}

function context(call: Call): APIContext {
	const headers = new Headers({ origin: ORIGIN })

	if (call.ticket !== undefined && call.ticket !== null) {
		headers.set(TICKET_HEADER, call.ticket)
	}

	const request = new Request(`${ORIGIN}${call.path}`, {
		method: call.method ?? 'GET',
		headers,
		body: call.body,
	})

	return apiContextStub(request, {
		params: call.params,
		locals: { user: call.user ?? null },
		clientAddress: call.address,
	})
}

function ticketFor(videoId: string, address: string): string {
	return tickets.signTicket(videoId, address)
}

function mode(kind: 'public' | 'private'): void {
	spyOn(policy, 'isPublicMode').mockReturnValue(kind === 'public')
	spyOn(policy, 'needsSignIn').mockImplementation((user) => kind === 'private' && !user)
}

interface Who {
	address: string
	ticket?: string | null
	user?: User | null
}

/** An empty body answers 400 after the ticket check and before any upstream work: 400 means the ticket was accepted, 401 that it was not. */
async function postSabr(who: Who): Promise<number> {
	const response = await sabrReload(
		context({
			...who,
			method: 'POST',
			path: `/player/${VIDEO}/sabr`,
			params: { id: VIDEO },
			body: '{}',
		}),
	)

	return response.status
}

async function postLicense(who: Who, body?: string): Promise<number> {
	const response = await license(
		context({
			...who,
			method: 'POST',
			path: `/player/${VIDEO}/license?drm=x`,
			params: { id: VIDEO },
			body,
		}),
	)

	return response.status
}

/** Runs `check` with the clock past a ticket's 15 minute life. */
async function afterExpiry(check: () => Promise<void> | void): Promise<void> {
	const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + (TICKET_TTL_SECONDS + 1) * 1000)

	try {
		await check()
	} finally {
		clock.mockRestore()
	}
}

describe('player routes', () => {
	afterEach(() => {
		spyOn(policy, 'isPublicMode').mockRestore()
		spyOn(policy, 'needsSignIn').mockRestore()
	})

	describe('POST /player/<id>/sabr in public mode', () => {
		beforeEach(() => {
			mode('public')
		})

		it('answers 401 to an anonymous request without a ticket', async () => {
			const response = await sabrReload(
				context({
					address: freshAddress(),
					method: 'POST',
					path: `/player/${VIDEO}/sabr`,
					params: { id: VIDEO },
					body: '{}',
				}),
			)

			expect(response.status).toBe(401)
			expect(await response.json()).toEqual({ error: 'unauthenticated' })
		})

		it('accepts a valid ticket for the video from the same client', async () => {
			const address = freshAddress()
			expect(await postSabr({ address, ticket: ticketFor(VIDEO, address) })).toBe(400)
		})

		it('answers 400 invalid to a body that is not JSON', async () => {
			const address = freshAddress()

			const response = await sabrReload(
				context({
					address,
					ticket: ticketFor(VIDEO, address),
					method: 'POST',
					path: `/player/${VIDEO}/sabr`,
					params: { id: VIDEO },
					body: 'not json',
				}),
			)

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'invalid' })
		})

		it('rejects an expired ticket', async () => {
			const address = freshAddress()
			const ticket = ticketFor(VIDEO, address)
			await afterExpiry(async () => {
				expect(await postSabr({ address, ticket })).toBe(401)
			})
		})

		it('rejects a ticket for another video', async () => {
			const address = freshAddress()
			const ticket = ticketFor(OTHER_VIDEO, address)
			expect(await postSabr({ address, ticket })).toBe(401)
		})

		it('rejects a ticket issued to another client', async () => {
			const ticket = ticketFor(VIDEO, freshAddress())
			expect(await postSabr({ address: freshAddress(), ticket })).toBe(401)
		})

		it('does not ask a signed-in user for a ticket', async () => {
			const user = userFactory.build()
			expect(await postSabr({ address: freshAddress(), user })).toBe(400)
		})
	})

	describe('POST /player/<id>/sabr in private mode', () => {
		beforeEach(() => {
			mode('private')
		})

		it('answers 401 to anonymous requests, ticket or not', async () => {
			const address = freshAddress()
			expect(await postSabr({ address })).toBe(401)
			const ticket = ticketFor(VIDEO, address)
			expect(await postSabr({ address, ticket })).toBe(401)
		})

		it('lets a signed-in user through without a ticket', async () => {
			const user = userFactory.build()
			expect(await postSabr({ address: freshAddress(), user })).toBe(400)
		})
	})

	describe('POST /player/<id>/license in public mode', () => {
		beforeEach(() => {
			mode('public')
		})

		it('requires a ticket for the video', async () => {
			const address = freshAddress()
			const wrongVideo = ticketFor(OTHER_VIDEO, address)
			expect(await postLicense({ address })).toBe(401)
			expect(await postLicense({ address, ticket: wrongVideo })).toBe(401)
		})

		it('accepts a valid ticket (then fails on the body, not on access)', async () => {
			const address = freshAddress()
			const ticket = ticketFor(VIDEO, address)
			expect(await postLicense({ address, ticket })).toBe(400)
		})
	})

	describe('the player bucket', () => {
		beforeEach(() => {
			mode('public')
		})

		it('refuses the license route once the bucket the watch document shares is empty', async () => {
			const address = freshAddress()
			const who = { address, ticket: ticketFor(VIDEO, address) }
			const { request } = context({ ...who, path: `/api/watch/${VIDEO}`, params: { id: VIDEO } })
			const caller = { request, user: null, clientAddress: address }

			for (let used = 0; used < LIMITS.player.capacity; used += 1) {
				expect(playerRetryAfter(caller)).toBeNull()
			}

			const limited = await license(
				context({
					...who,
					method: 'POST',
					path: `/player/${VIDEO}/license?drm=x`,
					params: { id: VIDEO },
					body: 'challenge',
				}),
			)

			expect(limited.status).toBe(429)
			expect(limited.headers.get('retry-after')).not.toBeNull()
		})
	})
})

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import type { APIContext } from 'astro'

import { TICKET_HEADER } from '#/lib/ticket'
import { tickets } from '#/server/auth/token-service'
import { LIMITS } from '#/server/limits'
import * as policy from '#/server/policy'
import { userFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import * as minter from './po-token'
import { poToken } from './routes'
import { playerRetryAfter } from './ticket-gate'

const VIDEO = 'DLOQOUWmRpI'

let addressCount = 0

function freshAddress(): string {
	addressCount += 1

	return `10.200.${addressCount}.9`
}

function context({
	videoId = VIDEO,
	user = null,
	ticket = null,
	address = freshAddress(),
}: {
	videoId?: string
	user?: ReturnType<typeof userFactory.build> | null
	ticket?: string | null
	address?: string
} = {}): APIContext {
	const headers = new Headers()

	if (ticket !== null) {
		headers.set(TICKET_HEADER, ticket)
	}

	const request = new Request(`http://localhost/player/${videoId}/po-token`, {
		method: 'POST',
		headers,
	})

	return apiContextStub(request, {
		params: { id: videoId },
		locals: { user },
		clientAddress: address,
	})
}

describe('player po-token route', () => {
	beforeEach(() => {
		spyOn(policy, 'isPublicMode').mockReturnValue(true)
		spyOn(policy, 'needsSignIn').mockReturnValue(false)
		spyOn(minter, 'mintPoToken').mockResolvedValue('minted-token')
	})

	afterEach(() => {
		spyOn(policy, 'isPublicMode').mockRestore()
		spyOn(policy, 'needsSignIn').mockRestore()
		spyOn(minter, 'mintPoToken').mockRestore()
	})

	describe('POST /player/<id>/po-token', () => {
		it('rejects an anonymous private-mode request even with a ticket', async () => {
			spyOn(policy, 'isPublicMode').mockReturnValue(false)
			spyOn(policy, 'needsSignIn').mockImplementation((user) => !user)
			const request = context()
			request.request.headers.set(TICKET_HEADER, tickets.signTicket(VIDEO, request.clientAddress))
			const response = await poToken(request)

			expect(response.status).toBe(401)
			expect(await response.json()).toEqual({ error: 'unauthenticated' })
			expect(minter.mintPoToken).not.toHaveBeenCalled()
		})

		it('requires a public anonymous request to carry a ticket for this video and client', async () => {
			const request = context()
			const missing = await poToken(request)
			expect(missing.status).toBe(401)
			request.request.headers.set(
				TICKET_HEADER,
				tickets.signTicket('aaaaaaaaaaa', request.clientAddress),
			)
			const wrongVideo = await poToken(request)
			expect(wrongVideo.status).toBe(401)
			request.request.headers.set(TICKET_HEADER, tickets.signTicket(VIDEO, '10.201.0.9'))
			const wrongClient = await poToken(request)
			expect(wrongClient.status).toBe(401)
			expect(minter.mintPoToken).not.toHaveBeenCalled()
		})

		it('rejects an invalid video id before minting', async () => {
			const response = await poToken(context({ videoId: 'bad', user: userFactory.build() }))

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'invalid' })
			expect(minter.mintPoToken).not.toHaveBeenCalled()
		})

		it('confirms minting is available without returning a token to a visitor with a valid ticket', async () => {
			const request = context()
			request.request.headers.set(TICKET_HEADER, tickets.signTicket(VIDEO, request.clientAddress))
			const response = await poToken(request)

			expect(response.status).toBe(204)
			expect(response.body).toBeNull()
			expect(response.headers.get('cache-control')).toBe('no-store')
			expect(minter.mintPoToken).toHaveBeenCalledTimes(1)
			expect(minter.mintPoToken).toHaveBeenCalledWith(VIDEO)
		})

		it('lets a signed-in private-mode user mint without a ticket', async () => {
			spyOn(policy, 'isPublicMode').mockReturnValue(false)
			spyOn(policy, 'needsSignIn').mockImplementation((user) => !user)
			const response = await poToken(context({ user: userFactory.build() }))

			expect(response.status).toBe(204)
			expect(response.body).toBeNull()
		})

		it('shares the player rate limit and refuses to mint when its bucket is empty', async () => {
			const request = context({ user: userFactory.build() })

			const caller = {
				request: request.request,
				user: request.locals.user,
				clientAddress: request.clientAddress,
			}

			for (let used = 0; used < LIMITS.player.capacity; used += 1) {
				playerRetryAfter(caller)
			}

			const response = await poToken(request)

			expect(response.status).toBe(429)
			expect(await response.json()).toEqual({ error: 'rate-limited' })
			expect(response.headers.get('retry-after')).not.toBeNull()
			expect(minter.mintPoToken).not.toHaveBeenCalled()
		})

		it('returns an uncached 503 when minting fails', async () => {
			spyOn(minter, 'mintPoToken').mockRejectedValue(new Error('BotGuard attestation rejected'))
			const response = await poToken(context({ user: userFactory.build() }))

			expect(response.status).toBe(503)
			expect(await response.json()).toEqual({ error: 'upstream' })
			expect(response.headers.get('cache-control')).toBe('no-store')
		})
	})
})

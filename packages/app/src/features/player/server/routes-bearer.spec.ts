import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import * as policy from '#/server/policy'
import { userFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { sabrReload } from './routes'
import { proxyGate } from './ticket-gate'

const VIDEO = 'DLOQOUWmRpI'

const ORIGIN = 'http://localhost'

let addressCount = 0

/** A client address no other test has used, so the player bucket starts full. */
function freshAddress(): string {
	addressCount += 1

	return `10.${Math.floor(addressCount / 250)}.${addressCount % 250}.77`
}

describe('player routes for a signed-in caller on a public instance', () => {
	const spies: { mockRestore: () => void }[] = []

	beforeEach(() => {
		spies.push(
			spyOn(policy, 'isPublicMode').mockReturnValue(true),
			spyOn(policy, 'needsSignIn').mockImplementation((user) => !user),
		)
	})

	afterEach(() => {
		for (const spy of spies.splice(0)) {
			spy.mockRestore()
		}
	})

	describe('without a ticket, as a native app with its bearer', () => {
		it('reloads SABR', async () => {
			const user = userFactory.build()

			// An empty body answers 400 once the access check has passed.
			const reloaded = await sabrReload(
				apiContextStub(
					new Request(`${ORIGIN}/player/${VIDEO}/sabr`, { method: 'POST', body: '{}' }),
					{
						params: { id: VIDEO },
						locals: { user },
						clientAddress: freshAddress(),
					},
				),
			)

			expect(reloaded.status).toBe(400)
		})

		it('passes the proxy gate', () => {
			const request = new Request(`${ORIGIN}/player/proxy/videoplayback`)
			const user = userFactory.build()

			expect(proxyGate({ request, user, clientAddress: freshAddress() })).toBeNull()
		})
	})

	it('still refuses an anonymous proxy request without a ticket', () => {
		const request = new Request(`${ORIGIN}/player/proxy/videoplayback`)

		expect(proxyGate({ request, user: null, clientAddress: freshAddress() })?.status).toBe(401)
	})
})

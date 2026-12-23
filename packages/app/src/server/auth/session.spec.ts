import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import type { AstroCookies } from 'astro'

import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'

import { db } from '../db'
import { openAppSession, resolveSession, startSession } from './session'
import { tokenService } from './token-service'

function uniqueId(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

async function createUser() {
	const id = uniqueId()
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })

	return row
}

/** The cookies a browser holding `jar` has after it receives what the server set on `cookies`. */
function received(jar: Record<string, string>, cookies: AstroCookies) {
	const set = [...cookies.headers()].map((header) => {
		const [pair = ''] = header.split(';')
		const separator = pair.indexOf('=')

		return [pair.slice(0, separator), pair.slice(separator + 1)] as const
	})

	return { ...jar, ...Object.fromEntries(set) }
}

/** The refresh token in `jar`, under the HTTPS or the plain HTTP cookie name. */
function refreshToken(jar: Record<string, string>): string | undefined {
	return jar['__Host-rt'] ?? jar.rt
}

describe('session', () => {
	describe('openAppSession', () => {
		it('returns the tokens and records an app session without cookies', async () => {
			const user = await createUser()

			const session = await openAppSession(user.id, 'Sousvide/1.0 CFNetwork', {
				client: 'ios',
				deviceName: 'Paul’s iPhone',
				appVersion: '1.0',
			})

			expect(session).toMatchObject({ expiresIn: 600 })

			expect(await tokenService.verifyAccess(session.accessToken)).toEqual({
				sub: user.id,
				sid: session.sessionId,
			})

			expect(tokenService.listSessions(user.id)).toMatchObject([
				{ id: session.sessionId, client: 'ios', deviceName: 'Paul’s iPhone' },
			])

			expect(session.refreshExpiresAt.getTime() - Date.now()).toBeGreaterThan(364 * 86_400_000)
		})

		it('issues a refresh token the token service accepts', async () => {
			const user = await createUser()
			const session = await openAppSession(user.id, null, { client: 'ios' })

			expect(await tokenService.rotate(session.refreshToken)).toMatchObject({
				status: 'rotated',
				claims: { sub: user.id, sid: session.sessionId },
			})
		})
	})

	describe('startSession', () => {
		it('still opens a web session and sets both cookies', async () => {
			const user = await createUser()
			const cookies = cookiesStub()

			await startSession(cookies, user.id, null)

			expect([...cookies.headers()]).toHaveLength(2)
			expect(tokenService.listSessions(user.id)).toMatchObject([{ client: 'web' }])
		})
	})

	describe('resolveSession', () => {
		const START = Date.UTC(2026, 5, 1)

		const MINUTE = 60_000

		afterEach(() => {
			setSystemTime()
		})

		/** A browser whose access token ran out, so its next request rotates the refresh token. */
		async function expiredBrowser() {
			setSystemTime(START)
			const user = await createUser()
			const cookies = cookiesStub()
			await startSession(cookies, user.id, null)
			setSystemTime(START + 11 * MINUTE)

			return { user, jar: received({}, cookies) }
		}

		it('keeps the session when the browser cancels the request that rotated its token', async () => {
			const { user, jar } = await expiredBrowser()

			// The browser drops this response, and with it the new refresh cookie, then asks again.
			await resolveSession(cookiesStub(jar))
			const retry = cookiesStub(jar)
			await resolveSession(retry)

			setSystemTime(START + 22 * MINUTE)
			const later = await resolveSession(cookiesStub(received(jar, retry)))

			expect(later?.user.id).toBe(user.id)
		})

		it('hands overlapping requests the same refresh cookie, whichever response lands last', async () => {
			const { jar } = await expiredBrowser()
			const first = cookiesStub(jar)
			const second = cookiesStub(jar)

			await Promise.all([resolveSession(first), resolveSession(second)])

			const current = refreshToken(received(jar, first))

			expect(current).not.toBe(refreshToken(jar))
			expect(refreshToken(received(jar, second))).toBe(current)
		})

		it('leaves the refresh cookie alone when the browser already has the current one', async () => {
			const { jar } = await expiredBrowser()
			const rotated = cookiesStub(jar)
			await resolveSession(rotated)
			const current = refreshToken(received(jar, rotated)) ?? ''

			// Only the access cookie is missing, so the request falls back to the refresh token.
			const again = cookiesStub({ rt: current, '__Host-rt': current })
			const session = await resolveSession(again)

			expect(session).not.toBeNull()
			expect(refreshToken(received({}, again))).toBeUndefined()
		})

		it('still revokes the session when a rotated token comes back after the grace window', async () => {
			const { jar } = await expiredBrowser()
			const rotated = cookiesStub(jar)
			await resolveSession(rotated)
			const current = received(jar, rotated)

			setSystemTime(START + 12 * MINUTE)

			expect(await resolveSession(cookiesStub(jar))).toBeNull()
			expect(await resolveSession(cookiesStub(current))).toBeNull()
		})
	})
})

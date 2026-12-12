// oxlint-disable eslint/max-lines

import { CryptoHasher } from 'bun'
import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { eq } from 'drizzle-orm'
import { SignJWT } from 'jose'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { refreshTokensTable, sessionsTable } from '../db/schema/users'
import {
	createRevokedSessions,
	createTokenService,
	summarizeUserAgent,
	sweepSessions,
} from './tokens'

const SECRET = 'a'.repeat(32)

const OTHER_SECRET = 'b'.repeat(32)

const DAY = 86_400_000

const START = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

async function setup(secrets = [SECRET]) {
	const user = await userRowFactory.transient({ db }).create()

	return { user, service: createTokenService({ db, secrets }) }
}

describe('auth tokens', () => {
	let clock: Mock<typeof Date.now>

	beforeEach(() => {
		clock = spyOn(Date, 'now').mockReturnValue(START)
	})

	afterEach(() => {
		clock.mockRestore()
	})

	describe('access tokens', () => {
		it('signs and verifies claims', async () => {
			const { service, user } = await setup()
			const jwt = await service.signAccess({ sub: user.id, sid: 'sid1' })
			expect(await service.verifyAccess(jwt)).toEqual({ sub: user.id, sid: 'sid1' })
		})

		it('accepts a token 30 s past its 10 min expiry and rejects it after that', async () => {
			const { service } = await setup()
			const jwt = await service.signAccess({ sub: 'u', sid: 's' })
			clock.mockReturnValue(START + 10 * 60_000 + 29_000)
			expect(await service.verifyAccess(jwt)).not.toBeNull()
			clock.mockReturnValue(START + 10 * 60_000 + 31_000)
			expect(await service.verifyAccess(jwt)).toBeNull()
		})

		it('rejects a tampered token', async () => {
			const { service } = await setup()
			const jwt = await service.signAccess({ sub: 'u', sid: 's' })
			const [header, payload, signature] = jwt.split('.')

			const forged = new TextEncoder().encode(
				JSON.stringify({ sub: 'admin', sid: 's', exp: 9_999_999_999 }),
			)

			expect(
				await service.verifyAccess(
					`${header}.${forged.toBase64({ alphabet: 'base64url', omitPadding: true })}.${signature}`,
				),
			).toBeNull()
			expect(await service.verifyAccess(`${header}.${payload}.${signature}x`)).toBeNull()
		})

		it('rejects an unsigned token with otherwise valid claims and a known kid', async () => {
			const { service } = await setup()
			const kid = new CryptoHasher('sha256').update(SECRET).digest('hex').slice(0, 16)

			const header = new TextEncoder()
				.encode(JSON.stringify({ alg: 'none', kid }))
				.toBase64({ alphabet: 'base64url', omitPadding: true })

			const payload = new TextEncoder()
				.encode(JSON.stringify({ sub: 'u', sid: 's', iat: START / 1000, exp: START / 1000 + 600 }))
				.toBase64({ alphabet: 'base64url', omitPadding: true })

			expect(await service.verifyAccess(`${header}.${payload}.`)).toBeNull()
		})

		it('rejects an unknown kid and an unsigned alg', async () => {
			const { service } = await setup()
			const foreign = createTokenService({ db, secrets: [OTHER_SECRET] })
			expect(
				await service.verifyAccess(await foreign.signAccess({ sub: 'u', sid: 's' })),
			).toBeNull()

			const noKid = await new SignJWT({ sid: 's' })
				.setProtectedHeader({ alg: 'HS256' })
				.setSubject('u')
				.setExpirationTime(Math.floor(START / 1000) + 600)
				.sign(new TextEncoder().encode(SECRET))

			expect(await service.verifyAccess(noKid)).toBeNull()
		})

		it('verifies tokens signed with any configured secret', async () => {
			const old = createTokenService({ db, secrets: [OTHER_SECRET] })
			const rotated = createTokenService({ db, secrets: [SECRET, OTHER_SECRET] })
			expect(
				await rotated.verifyAccess(await old.signAccess({ sub: 'u', sid: 's' })),
			).not.toBeNull()
		})

		it('rejects a revoked sid before its exp, and after a restart', async () => {
			const { service, user } = await setup()
			const { sessionId } = service.createSession(user.id, null)
			const jwt = await service.signAccess({ sub: user.id, sid: sessionId })
			expect(await service.verifyAccess(jwt)).not.toBeNull()

			service.revokeSession(sessionId)
			expect(await service.verifyAccess(jwt)).toBeNull()

			const restarted = createTokenService({ db, secrets: [SECRET] })
			expect(await restarted.verifyAccess(jwt)).toBeNull()
		})
	})

	describe('revoked sessions', () => {
		it('keeps the later window when a revocation arrives again or out of order', () => {
			let at = START
			const revoked = createRevokedSessions(() => at)

			revoked.add('s', START + DAY)
			revoked.add('s', START)
			at = START + DAY + 60_000

			expect(revoked.has('s')).toBe(true)
		})
	})

	describe('refresh rotation', () => {
		it('rotates a token and refuses nothing on the new one', async () => {
			const { service, user } = await setup()

			const { sessionId, refreshToken } = service.createSession(
				user.id,
				'Mozilla/5.0 Firefox/130.0 (Macintosh; Mac OS X 10.15)',
			)

			const first = await service.rotate(refreshToken)
			expect(first).toMatchObject({ status: 'rotated', claims: { sub: user.id, sid: sessionId } })

			if (first.status !== 'rotated') {
				throw new Error('unreachable')
			}

			expect(first.refreshToken).not.toBe(refreshToken)

			clock.mockReturnValue(START + 5 * 60_000)
			const second = await service.rotate(first.refreshToken)
			expect(second.status).toBe('rotated')

			// oxlint-disable-next-line typescript/no-non-null-assertion
			const session = db.select().from(sessionsTable).where(eq(sessionsTable.id, sessionId)).get()!
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(session.lastUsedAt!.getTime()).toBe(START + 5 * 60_000)
			expect(session.userAgent).toBe('Firefox on macOS')
		})

		it('gives invalid for an unknown token', async () => {
			const { service } = await setup()
			expect(await service.rotate('nope')).toEqual({ status: 'invalid' })
		})

		it('shares concurrent rotations: one new token, the other grace', async () => {
			const { service, user } = await setup()
			const { sessionId, refreshToken } = service.createSession(user.id, null)
			const [a, b] = await Promise.all([service.rotate(refreshToken), service.rotate(refreshToken)])
			expect(a.status).toBe('rotated')
			expect(b).toMatchObject({ status: 'grace', claims: { sub: user.id, sid: sessionId } })

			const rows = db
				.select()
				.from(refreshTokensTable)
				.where(eq(refreshTokensTable.sessionId, sessionId))
				.all()

			expect(rows).toHaveLength(2)
		})

		it('gives grace for reuse within 30 s', async () => {
			const { service, user } = await setup()
			const { refreshToken } = service.createSession(user.id, null)
			await service.rotate(refreshToken)
			clock.mockReturnValue(START + 29_000)
			// oxlint-disable-next-line unicorn/no-await-expression-member
			expect((await service.rotate(refreshToken)).status).toBe('grace')
		})

		it('revokes the whole family on reuse after 30 s', async () => {
			const { service, user } = await setup()
			const { sessionId, refreshToken } = service.createSession(user.id, null)
			const rotated = await service.rotate(refreshToken)

			if (rotated.status !== 'rotated') {
				throw new Error('unreachable')
			}

			const jwt = await service.signAccess({ sub: user.id, sid: sessionId })

			clock.mockReturnValue(START + 31_000)
			expect(await service.rotate(refreshToken)).toEqual({ status: 'reuse' })
			expect(await service.rotate(rotated.refreshToken)).toEqual({ status: 'invalid' })
			expect(await service.verifyAccess(jwt)).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			const session = db.select().from(sessionsTable).where(eq(sessionsTable.id, sessionId)).get()!
			expect(session.revokedAt).not.toBeNull()
		})

		it('detects reuse of the first token after 30 days while the family stays active', async () => {
			const { service, user } = await setup()
			const { sessionId, refreshToken: firstRefreshToken } = service.createSession(user.id, null)
			const first = await service.rotate(firstRefreshToken)

			if (first.status !== 'rotated') {
				throw new Error('unreachable')
			}

			let latestRefreshToken = first.refreshToken

			for (const day of [20, 40]) {
				clock.mockReturnValue(START + day * DAY)
				// oxlint-disable-next-line eslint/no-await-in-loop
				const result = await service.rotate(latestRefreshToken)

				if (result.status !== 'rotated') {
					throw new Error(`day ${day}: ${result.status}`)
				}

				latestRefreshToken = result.refreshToken
			}

			clock.mockReturnValue(START + 40 * DAY + 31_000)
			expect(await service.rotate(firstRefreshToken)).toEqual({ status: 'reuse' })
			expect(await service.rotate(latestRefreshToken)).toEqual({ status: 'invalid' })
			// oxlint-disable-next-line typescript/no-non-null-assertion
			const session = db.select().from(sessionsTable).where(eq(sessionsTable.id, sessionId)).get()!
			expect(session.revokedAt).not.toBeNull()
		})

		it('expires after 30 days idle', async () => {
			const { service, user } = await setup()
			const { refreshToken } = service.createSession(user.id, null)
			clock.mockReturnValue(START + 30 * DAY + 1)
			expect(await service.rotate(refreshToken)).toEqual({ status: 'invalid' })
		})

		it('expires after 90 days even when used regularly', async () => {
			const { service, user } = await setup()
			let { refreshToken } = service.createSession(user.id, null)

			for (let day = 20; day < 90; day += 20) {
				clock.mockReturnValue(START + day * DAY)
				// oxlint-disable-next-line eslint/no-await-in-loop
				const result = await service.rotate(refreshToken)

				if (result.status !== 'rotated') {
					throw new Error(`day ${day}: ${result.status}`)
				}

				// oxlint-disable-next-line eslint/prefer-destructuring
				refreshToken = result.refreshToken
			}

			clock.mockReturnValue(START + 90 * DAY + 1)
			expect(await service.rotate(refreshToken)).toEqual({ status: 'invalid' })
		})
	})

	describe('revocation and sweep', () => {
		it('revokes all sessions except one', async () => {
			const { service, user } = await setup()
			const keep = service.createSession(user.id, null)
			const drop = service.createSession(user.id, null)
			service.revokeAllSessions(user.id, { except: keep.sessionId })
			// oxlint-disable-next-line unicorn/no-await-expression-member
			expect((await service.rotate(drop.refreshToken)).status).toBe('invalid')
			// oxlint-disable-next-line unicorn/no-await-expression-member
			expect((await service.rotate(keep.refreshToken)).status).toBe('rotated')
		})

		it('sweeps long-revoked and idle families but keeps live ones', async () => {
			const { service, user } = await setup()
			const live = service.createSession(user.id, null)
			const revoked = service.createSession(user.id, null)
			service.revokeSession(revoked.sessionId)

			// oxlint-disable-next-line eslint/func-style
			const remaining = () =>
				db
					.select({ id: sessionsTable.id })
					.from(sessionsTable)
					.where(eq(sessionsTable.userId, user.id))
					.all()
					.map((row) => row.id)

			clock.mockReturnValue(START + 60_000)
			sweepSessions(db)
			expect(remaining().toSorted()).toEqual([live.sessionId, revoked.sessionId].toSorted())

			clock.mockReturnValue(START + 11 * 60_000)
			sweepSessions(db)
			expect(remaining()).toEqual([live.sessionId])

			clock.mockReturnValue(START + 31 * DAY)
			sweepSessions(db)
			expect(remaining()).toEqual([])
			const tokens = db.select().from(refreshTokensTable).all()
			expect(tokens.some((row) => row.sessionId === live.sessionId)).toBe(false)
		})
	})

	describe('summarizeUserAgent', () => {
		it('keeps only a browser and OS label', () => {
			expect(summarizeUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Edg/120')).toBe(
				'Edge on Windows',
			)
			expect(summarizeUserAgent(null)).toBeNull()
		})
	})
})

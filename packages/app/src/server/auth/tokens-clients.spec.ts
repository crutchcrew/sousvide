import { beforeEach, describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { sessionFactory } from '#tests/factories/session'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { sessionsTable } from '../db/schema/users'
import { createTokenService, sweepSessions } from './tokens'

const DAY = 86_400_000

const START = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

function sessionRow(sessionId: string) {
	return db.select().from(sessionsTable).where(eq(sessionsTable.id, sessionId)).get()
}

async function rotationStatus(service: ReturnType<typeof createTokenService>, token: string) {
	const result = await service.rotate(token)

	return result.status
}

describe('session clients', () => {
	let time = START

	beforeEach(() => {
		time = START
	})

	async function setup() {
		const user = await userRowFactory.transient({ db }).create()

		return { user, service: createTokenService({ db, secrets: ['a'.repeat(32)], now: () => time }) }
	}

	describe('createSession', () => {
		it('defaults to a web session with the 90 day limit', async () => {
			const { user, service } = await setup()
			const { sessionId, expiresAt } = service.createSession(user.id, null)

			expect(sessionRow(sessionId)).toMatchObject({
				client: 'web',
				deviceName: null,
				appVersion: null,
			})

			expect(expiresAt.getTime()).toBe(START + 90 * DAY)
		})

		it('stores the app session metadata and gives it a year', async () => {
			const { user, service } = await setup()

			const { sessionId, expiresAt } = service.createSession(user.id, null, {
				client: 'ios',
				deviceName: 'Paul’s iPhone',
				appVersion: '1.2.0',
			})

			expect(sessionRow(sessionId)).toMatchObject({
				client: 'ios',
				deviceName: 'Paul’s iPhone',
				appVersion: '1.2.0',
			})

			expect(expiresAt.getTime()).toBe(START + 365 * DAY)
		})
	})

	describe('idle lifetime', () => {
		it('ends a web session after 30 idle days but keeps an app session', async () => {
			const { user, service } = await setup()
			const web = service.createSession(user.id, null)
			const ios = service.createSession(user.id, null, { client: 'ios' })
			time = START + 31 * DAY

			expect(await rotationStatus(service, web.refreshToken)).toBe('invalid')
			expect(await rotationStatus(service, ios.refreshToken)).toBe('rotated')
		})

		it('ends an app session after 90 idle days', async () => {
			const { user, service } = await setup()
			const ios = service.createSession(user.id, null, { client: 'ios' })
			time = START + 91 * DAY

			expect(await rotationStatus(service, ios.refreshToken)).toBe('invalid')
		})
	})

	describe('sweepSessions', () => {
		it('removes the idle web session and keeps the app session', async () => {
			const { user, service } = await setup()
			const web = service.createSession(user.id, null)
			const ios = service.createSession(user.id, null, { client: 'ios' })
			sweepSessions(db, START + 31 * DAY)

			expect(sessionRow(web.sessionId)).toBeUndefined()
			expect(sessionRow(ios.sessionId)).toBeDefined()
		})

		it('removes an app session idle for more than 90 days', async () => {
			const { user, service } = await setup()
			const ios = service.createSession(user.id, null, { client: 'ios' })
			sweepSessions(db, START + 91 * DAY)

			expect(sessionRow(ios.sessionId)).toBeUndefined()
		})
	})

	describe('listSessions', () => {
		it('lists live sessions with the most recently used first', async () => {
			const { user, service } = await setup()
			const older = service.createSession(user.id, 'Mozilla/5.0 (Macintosh) Firefox/120')
			time = START + 1000
			const newer = service.createSession(user.id, null, { client: 'ios', deviceName: 'iPhone' })

			expect(service.listSessions(user.id)).toMatchObject([
				{ id: newer.sessionId, client: 'ios', deviceName: 'iPhone' },
				{ id: older.sessionId, client: 'web', userAgent: 'Firefox on macOS' },
			])

			time = START + 2000
			await service.rotate(older.refreshToken)

			expect(service.listSessions(user.id).map((session) => session.id)).toEqual([
				older.sessionId,
				newer.sessionId,
			])
		})

		it('leaves out revoked, expired and other users’ sessions', async () => {
			const { user, service } = await setup()
			const stranger = await userRowFactory.transient({ db }).create()
			const live = service.createSession(user.id, null)
			const revoked = service.createSession(user.id, null)
			service.revokeSession(revoked.sessionId)
			service.createSession(stranger.id, null)

			await sessionFactory.transient({ db }).create({
				userId: user.id,
				expiresAt: new Date(START - DAY),
				createdAt: new Date(START - DAY),
			})

			expect(service.listSessions(user.id).map((session) => session.id)).toEqual([live.sessionId])
		})

		it('leaves out a web session that has been idle too long', async () => {
			const { user, service } = await setup()
			service.createSession(user.id, null)
			const ios = service.createSession(user.id, null, { client: 'ios' })
			time = START + 31 * DAY

			expect(service.listSessions(user.id).map((session) => session.id)).toEqual([ios.sessionId])
		})
	})

	describe('revokeOwnSession', () => {
		it('revokes the user’s own session and rejects its refresh token', async () => {
			const { user, service } = await setup()
			const session = service.createSession(user.id, null, { client: 'ios' })

			expect(service.revokeOwnSession(user.id, session.sessionId)).toBe(true)
			expect(await rotationStatus(service, session.refreshToken)).toBe('invalid')
			expect(service.listSessions(user.id)).toEqual([])
		})

		it('refuses another user’s session and leaves it live', async () => {
			const { user, service } = await setup()
			const stranger = await userRowFactory.transient({ db }).create()
			const session = service.createSession(user.id, null)

			expect(service.revokeOwnSession(stranger.id, session.sessionId)).toBe(false)
			expect(service.listSessions(user.id)).toHaveLength(1)
		})

		it('returns false for an unknown or already revoked session', async () => {
			const { user, service } = await setup()
			const session = service.createSession(user.id, null)
			service.revokeSession(session.sessionId)

			expect(service.revokeOwnSession(user.id, session.sessionId)).toBe(false)
			expect(service.revokeOwnSession(user.id, 'nope')).toBe(false)
		})
	})
})

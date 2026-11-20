import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { createTokenService } from './tokens'

const START = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

describe('refresh successor re-delivery', () => {
	const SECRET_A = 'a'.repeat(32)

	const SECRET_B = 'b'.repeat(32)

	let time = START

	async function winner(secrets: string[]) {
		time = START
		const user = await userRowFactory.transient({ db }).create()
		const service = createTokenService({ db, secrets, now: () => time })
		const session = service.createSession(user.id, null)
		const won = await service.rotate(session.refreshToken)

		if (won.status !== 'rotated') {
			throw new Error('unreachable')
		}

		return { user, service, session, won }
	}

	describe('within the 30 s window', () => {
		it('gives the replayed parent the winner’s successor', async () => {
			const { service, session, won } = await winner([SECRET_A])
			time = START + 10_000

			expect(await service.rotate(session.refreshToken)).toMatchObject({
				status: 'grace',
				refreshToken: won.refreshToken,
			})
		})

		it('gives the current token itself back', async () => {
			const { service, won } = await winner([SECRET_A])
			time = START + 10_000

			expect(await service.rotate(won.refreshToken)).toMatchObject({
				status: 'grace',
				refreshToken: won.refreshToken,
			})
		})

		it('still finds the successor after the primary secret changes', async () => {
			const { user, session, won } = await winner([SECRET_A])
			time = START + 10_000
			const rolled = createTokenService({ db, secrets: [SECRET_B, SECRET_A], now: () => time })

			expect(await rolled.rotate(session.refreshToken)).toMatchObject({
				status: 'grace',
				claims: { sub: user.id },
				refreshToken: won.refreshToken,
			})
		})

		it('mints the next successor under the new primary secret', async () => {
			const { session, won } = await winner([SECRET_A])
			const rolled = createTokenService({ db, secrets: [SECRET_B, SECRET_A], now: () => time })
			time = START + 31_000
			const next = await rolled.rotate(won.refreshToken)

			expect(next.status).toBe('rotated')

			time = START + 40_000

			const replay = await rolled.rotate(session.refreshToken)

			expect(replay.status).toBe('reuse')
		})
	})

	describe('after the 30 s window', () => {
		it('treats the replayed parent as reuse and revokes the family', async () => {
			const { service, session, won } = await winner([SECRET_A])
			time = START + 40_000

			expect(await service.rotate(session.refreshToken)).toEqual({ status: 'reuse' })
			expect(await service.rotate(session.refreshToken)).toEqual({ status: 'invalid' })
			expect(await service.rotate(won.refreshToken)).toEqual({ status: 'invalid' })
		})
	})

	describe('concurrent calls for one token', () => {
		it('gives the second call the same successor as the first', async () => {
			time = START
			const user = await userRowFactory.transient({ db }).create()
			const service = createTokenService({ db, secrets: [SECRET_A], now: () => time })
			const session = service.createSession(user.id, null)

			const [first, second] = await Promise.all([
				service.rotate(session.refreshToken),
				service.rotate(session.refreshToken),
			])

			expect(first.status).toBe('rotated')

			expect(second).toMatchObject({
				status: 'grace',
				refreshToken: first.status === 'rotated' ? first.refreshToken : undefined,
			})
		})
	})
})

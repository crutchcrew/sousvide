import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { eq } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { refreshTokensTable } from '../db/schema/users'
import { createTokenService, type RotateResult } from './tokens'

const START = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

async function setup() {
	const user = await userRowFactory.transient({ db }).create()
	const service = createTokenService({ db, secrets: ['a'.repeat(32)] })

	return { user, service, ...service.createSession(user.id, null) }
}

function rowCount(sessionId: string): number {
	return db
		.select()
		.from(refreshTokensTable)
		.where(eq(refreshTokensTable.sessionId, sessionId))
		.all().length
}

describe('rotation limits', () => {
	let clock: Mock<typeof Date.now>

	beforeEach(() => {
		clock = spyOn(Date, 'now').mockReturnValue(START)
	})

	afterEach(() => {
		clock.mockRestore()
	})

	it('gives grace without writing a row when the current token comes back within 30 s', async () => {
		const { service, user, sessionId, refreshToken } = await setup()
		const first = await service.rotate(refreshToken)

		if (first.status !== 'rotated') {
			throw new Error('unreachable')
		}

		const results: RotateResult[] = []

		for (const offset of [5000, 10_000, 15_000, 25_000]) {
			clock.mockReturnValue(START + offset)
			// oxlint-disable-next-line eslint/no-await-in-loop -- each call depends on the clock set before it
			results.push(await service.rotate(first.refreshToken))
		}

		expect(results).toMatchObject(
			Array.from({ length: 4 }, () => ({
				status: 'grace',
				claims: { sub: user.id, sid: sessionId },
			})),
		)

		expect(rowCount(sessionId)).toBe(2)
		clock.mockReturnValue(START + 31_000)

		const next = await service.rotate(first.refreshToken)

		expect(next.status).toBe('rotated')
	})

	it('keeps only the newest 200 rotated hashes; older reuse is invalid', async () => {
		const { service, sessionId, refreshToken: firstToken } = await setup()
		let current = firstToken

		for (let i = 1; i <= 230; i += 1) {
			clock.mockReturnValue(START + i * 31_000)
			// oxlint-disable-next-line eslint/no-await-in-loop -- each rotation needs the previous token
			const result = await service.rotate(current)

			if (result.status !== 'rotated') {
				throw new Error('unreachable')
			}

			current = result.refreshToken
		}

		expect(rowCount(sessionId)).toBe(201)
		expect(await service.rotate(firstToken)).toEqual({ status: 'invalid' })
	})
})

import { describe, expect, it } from 'bun:test'

import { createApiTokens } from '#/server/auth/invidious/api-tokens'
import { toUser } from '#/server/user'
import { apiTokenRowFactory } from '#tests/factories/api-token'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler, GET } from './index'

const { db } = createTestDb()

describe('GET /api/account/tokens', () => {
	describeAuthz([{ method: 'GET', path: '/api/account/tokens', handler: GET }])

	describe('for a signed-in user', () => {
		it('lists only their active tokens without hashes, uncached', async () => {
			const aliceRow = await userRowFactory.transient({ db }).create()
			const bobRow = await userRowFactory.transient({ db }).create()

			const phoneToken = await apiTokenRowFactory.transient({ db }).create({
				userId: aliceRow.id,
				label: 'Phone',
				scopes: [':feed'],
				createdAt: new Date('2026-01-02T03:04:05.000Z'),
				lastUsedAt: new Date('2026-02-03T04:05:06.000Z'),
				expiresAt: new Date('2026-03-04T05:06:07.000Z'),
			})

			await apiTokenRowFactory
				.transient({ db })
				.create({ userId: aliceRow.id, label: 'Old', revokedAt: new Date() })
			await apiTokenRowFactory.transient({ db }).create({ userId: bobRow.id, label: 'Bob phone' })

			const handler = createGetHandler(createApiTokens({ database: db }))

			const response = await handler(
				apiContextStub(new Request('http://localhost/api/account/tokens'), {
					locals: { user: toUser(aliceRow) },
				}),
			)

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(await response.json()).toEqual({
				tokens: [
					{
						id: phoneToken.id,
						label: 'Phone',
						scopes: [':feed'],
						createdAt: '2026-01-02T03:04:05.000Z',
						lastUsedAt: '2026-02-03T04:05:06.000Z',
						expiresAt: '2026-03-04T05:06:07.000Z',
					},
				],
			})
		})
	})
})

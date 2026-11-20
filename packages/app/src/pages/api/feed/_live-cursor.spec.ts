import { describe, expect, it } from 'bun:test'

import { encodeSubscriptionCursor } from '#/features/feed/server/feed'
import type { User } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler } from './live'

const { db } = createTestDb()

const keyset = { publishedAt: 1_700_000_000_000, id: 'zzzzzzzzzzz' }

async function get(user: User, cursor: string): Promise<Response> {
	const request = new Request(
		`https://video.example/api/feed/live?cursor=${encodeURIComponent(cursor)}`,
	)

	const response = await createGetHandler(db)(apiContextStub(request, { locals: { user } }))

	return response
}

describe('GET /api/feed/live cursor', () => {
	it.each([
		['text that is not a cursor', 'not a cursor'],
		['a raw token', 'YWJj'],
		['a cursor of the subscriptions latest tab', encodeSubscriptionCursor('latest', keyset) ?? ''],
		['a cursor of the subscriptions hidden tab', encodeSubscriptionCursor('hidden', keyset) ?? ''],
	])('answers 400 INVALID_CURSOR for %s', async (_name, cursor) => {
		const gertUser = await userRowFactory.transient({ db }).create({ displayName: 'Gert' })
		const response = await get(gertUser, cursor)

		expect(response.status).toBe(400)
		expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
	})

	it('accepts a cursor of its own list', async () => {
		const hanaUser = await userRowFactory.transient({ db }).create({ displayName: 'Hana' })
		const response = await get(hanaUser, encodeSubscriptionCursor('live', keyset) ?? '')

		expect(response.status).toBe(200)
	})
})

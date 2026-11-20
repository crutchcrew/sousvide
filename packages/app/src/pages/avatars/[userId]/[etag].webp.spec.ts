import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import { eq } from 'drizzle-orm'
import sharp from 'sharp'

import { setAvatar } from '#/server/avatar'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import * as policy from '#/server/policy'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './[etag].webp'

const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const row = await userRowFactory
	.transient({ db })
	.create({ id: userId, username: `cache-${userId}` })

const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
	.png()
	.toBuffer()

const avatarUrl = await setAvatar(row.id, png, 'upload')

describe('GET /avatars/[userId]/[etag].webp', () => {
	afterAll(() => {
		db.delete(usersTable).where(eq(usersTable.id, userId)).run()
	})

	it.each([
		['public', 'public, max-age=31536000, immutable'],
		['private', 'private, no-cache'],
	])('uses %s caching for the configured access mode', async (mode, cacheControl) => {
		const access = spyOn(policy, 'isPublicMode').mockReturnValue(mode === 'public')

		const url = new URL(avatarUrl, 'http://localhost')

		const params = { userId: row.id, etag: url.pathname.split('/').at(-1)?.replace('.webp', '') }
		const locals = { user: toUser(row) }

		try {
			// oxlint-disable-next-line eslint/new-cap
			const response = await GET(apiContextStub(new Request(url), { params, locals }))
			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe(cacheControl)

			const conditional = new Request(url, {
				headers: { 'If-None-Match': response.headers.get('ETag') ?? '' },
			})

			// oxlint-disable-next-line eslint/new-cap
			const revalidated = await GET(apiContextStub(conditional, { params, locals }))

			expect(revalidated.status).toBe(304)
		} finally {
			access.mockRestore()
		}
	})

	it.each([
		['the exact tag', (tag: string) => tag, 304],
		['a weak tag', (tag: string) => `W/${tag}`, 304],
		['*', () => '*', 304],
		['a list holding the tag', (tag: string) => `"0000000000000000", ${tag}`, 304],
		['a quoted comma before the tag', (tag: string) => `"a,b", W/${tag}`, 304],
		['another tag', () => '"0000000000000000"', 200],
	])('If-None-Match with %s answers %d', async (_label, header, status) => {
		const url = new URL(avatarUrl, 'http://localhost')
		const etag = url.pathname.split('/').at(-1)?.replace('.webp', '') ?? ''

		const request = new Request(url, { headers: { 'If-None-Match': header(`"${etag}"`) } })

		// oxlint-disable-next-line eslint/new-cap
		const response = await GET(
			apiContextStub(request, { params: { userId: row.id, etag }, locals: { user: toUser(row) } }),
		)

		expect(response.status).toBe(status)
	})
})

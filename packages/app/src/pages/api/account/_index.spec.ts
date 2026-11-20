import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'
import { eq } from 'drizzle-orm'

import { EMAIL_ERRORS } from '#/lib/email'
import { userCache } from '#/server/auth/user-cache'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { GET, PATCH } from './index'

const URL = 'http://localhost/api/account'

/* The shared database outlives a run and the email column is unique, so every run brings its own addresses. */
const run = crypto.randomUUID().slice(0, 8)

const ownEmail = `person+${run}@example.com`

async function createUser(
	fields: { email?: string; displayName?: string; passwordHash?: string } = {},
) {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory
		.transient({ db })
		.create({ id, username: `user-${id}`, ...fields })

	return row
}

function stored(id: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, id)).get()
}

/** Sends `body` as the account's current stored self, as the middleware would have loaded it. */
async function update(id: string, body: string, contentType = 'application/json') {
	const current = stored(id)

	if (!current) {
		throw new Error('The profile test user is missing')
	}

	const user = toUser(current)
	userCache.set(user.id, user)

	const request = new Request(URL, {
		method: 'PATCH',
		headers: { 'content-type': contentType },
		body,
	})

	// oxlint-disable-next-line eslint/new-cap
	const response = await PATCH(apiContextStub(request, { locals: { user } }))

	return response
}

describe('/api/account', () => {
	describeAuthz([
		{ method: 'GET', path: '/api/account', handler: GET },
		{ method: 'PATCH', path: '/api/account', handler: PATCH },
	])

	describe('GET', () => {
		it('returns exactly the seven public account fields and the preferences, uncached', async () => {
			const alice = await createUser({
				displayName: 'Alice',
				email: `alice-${run}@example.com`,
				passwordHash: 'secret-hash',
			})

			// oxlint-disable-next-line eslint/new-cap
			const response = await GET(
				apiContextStub(new Request(URL), { locals: { user: toUser(alice) } }),
			)

			const text = await response.text()
			const body = type({ user: 'object', preferences: 'object' }).assert(JSON.parse(text))

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(text).not.toContain('secret-hash')
			expect(body.user).toEqual({
				id: alice.id,
				username: alice.username,
				displayName: 'Alice',
				email: alice.email,
				avatarUrl: alice.avatarUrl,
				role: 'user',
				createdAt: alice.createdAt.toISOString(),
			})
			expect(body.preferences).toMatchObject({ colorScheme: 'system', seekStep: 10 })
		})
	})

	describe('PATCH', () => {
		let alice: Awaited<ReturnType<typeof createUser>>
		const takenEmail = `taken-${crypto.randomUUID()}@example.com`

		beforeAll(async () => {
			alice = await createUser()
			await createUser({ email: takenEmail })
		})

		it('normalizes and saves both fields, answers the account and invalidates the cached user', async () => {
			const response = await update(
				alice.id,
				JSON.stringify({ displayName: ' José  Smith ', email: ` ${ownEmail.toUpperCase()} ` }),
			)

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(await response.json()).toEqual({
				user: {
					id: alice.id,
					username: alice.username,
					displayName: 'José Smith',
					email: ownEmail,
					avatarUrl: alice.avatarUrl,
					role: 'user',
					createdAt: alice.createdAt.toISOString(),
				},
			})
			expect(stored(alice.id)).toMatchObject({
				displayName: 'José Smith',
				email: ownEmail,
			})
			expect(userCache.get(alice.id)).toBeNull()
		})

		it('leaves both stored fields intact for an invalid or a taken email', async () => {
			const invalid = await update(
				alice.id,
				JSON.stringify({ displayName: 'Changed', email: 'bad@-example.com' }),
			)

			const duplicate = await update(
				alice.id,
				JSON.stringify({ displayName: 'Changed', email: ` ${takenEmail.toUpperCase()} ` }),
			)

			expect(invalid.status).toBe(400)
			expect(await invalid.json()).toMatchObject({
				error: { code: 'INVALID_EMAIL', message: EMAIL_ERRORS.INVALID_EMAIL },
			})
			expect(duplicate.status).toBe(400)
			expect(await duplicate.json()).toMatchObject({
				error: { code: 'EMAIL_IS_ALREADY_TAKEN', message: EMAIL_ERRORS.EMAIL_IS_ALREADY_TAKEN },
			})
			expect(stored(alice.id)).toMatchObject({
				displayName: 'José Smith',
				email: ownEmail,
			})
		})

		it('saves the name alone and leaves the stored email as it was', async () => {
			const renamed = await update(alice.id, JSON.stringify({ displayName: '  Just   a name ' }))

			expect(await renamed.json()).toMatchObject({
				user: { displayName: 'Just a name', email: ownEmail },
			})
			expect(stored(alice.id)).toMatchObject({
				displayName: 'Just a name',
				email: ownEmail,
			})
		})

		it.each([
			['null', null],
			['a blank string', ' '],
		])('clears a field sent as %s and keeps the other', async (_name, blank) => {
			const noEmail = await update(alice.id, JSON.stringify({ email: blank }))

			expect(await noEmail.json()).toMatchObject({
				user: { displayName: 'Just a name', email: null },
			})

			await update(alice.id, JSON.stringify({ email: ownEmail }))
			const noName = await update(alice.id, JSON.stringify({ displayName: blank }))

			expect(await noName.json()).toMatchObject({
				user: { displayName: null, email: ownEmail },
			})

			await update(alice.id, JSON.stringify({ displayName: 'Just a name' }))
		})

		it('refuses a name with control characters or over 50 characters', async () => {
			const control = await update(alice.id, JSON.stringify({ displayName: 'Al\u0000ice' }))
			const long = await update(alice.id, JSON.stringify({ displayName: 'x'.repeat(51) }))

			expect([control.status, long.status]).toEqual([400, 400])
			expect(await control.json()).toMatchObject({ error: { code: 'INVALID_DISPLAY_NAME' } })
			expect(stored(alice.id)?.displayName).toBe('Just a name')
		})

		it.each([
			['an empty object', '{}', 'INVALID_BODY'],
			['an array', '["José"]', 'INVALID_BODY'],
			['a number for the name', '{"displayName":1}', 'INVALID_BODY'],
			['text that is not JSON', 'displayName=Form', 'INVALID_JSON'],
		])('answers 400 for %s', async (_name, body, code) => {
			const response = await update(alice.id, body)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code } })
		})

		it('never reads a form body, whatever its content type says', async () => {
			const response = await update(
				alice.id,
				new URLSearchParams({ displayName: 'From a form' }).toString(),
				'application/x-www-form-urlencoded',
			)

			expect(response.status).toBe(400)
			expect(stored(alice.id)?.displayName).toBe('Just a name')
		})
	})
})

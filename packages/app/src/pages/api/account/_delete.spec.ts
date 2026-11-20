import { password } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { openAppSession } from '#/server/auth/session'
import { tokenService } from '#/server/auth/token-service'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import { DELETE } from './index'

async function createUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory.transient({ db }).create({
		id,
		username: `user-${id}`,
		passwordHash: await password.hash('correct horse battery'),
	})

	return row
}

function stored(id: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, id)).get()
}

function deletion(
	row: Awaited<ReturnType<typeof createUser>>,
	credential: 'bearer' | 'cookie',
	body: string = JSON.stringify({ password: 'correct horse battery', username: row.username }),
) {
	return apiContextStub(new Request('http://localhost/api/account', { method: 'DELETE', body }), {
		locals: { user: toUser(row), credential, sessionId: null },
		clientAddress: '192.0.2.50',
	})
}

describe('DELETE /api/account', () => {
	describeAuthz([{ method: 'DELETE', path: '/api/account', handler: DELETE }])

	describe('with a confirmation', () => {
		let restoreHashing: () => void

		beforeAll(() => {
			restoreHashing = fakePasswordHashing()
		})

		afterAll(() => {
			restoreHashing()
		})

		it.each(['bearer', 'cookie'] as const)(
			'answers a %s caller 204 without a cookie or a redirect, and removes the account and its sessions',
			async (credential) => {
				const alice = await createUser()
				const session = await openAppSession(alice.id, null, { client: 'ios' })
				const context = deletion(alice, credential)

				// oxlint-disable-next-line eslint/new-cap
				const answer = await DELETE(context)
				const rotated = await tokenService.rotate(session.refreshToken)

				expect(answer.status).toBe(204)
				expect(answer.headers.get('Cache-Control')).toBe('no-store')
				expect(answer.headers.has('Location')).toBe(false)
				expect(answer.headers.has('Set-Cookie')).toBe(false)
				expect([...context.cookies.headers()]).toEqual([])
				expect(stored(alice.id)).toBeUndefined()
				expect(rotated.status).toBe('invalid')
			},
		)

		it.each([
			['the wrong username', { username: 'somebody-else' }, 'USERNAME_MISMATCH'],
			['the wrong password', { password: 'not the password' }, 'INVALID_PASSWORD'],
		])('keeps the account and answers 400 for %s', async (_name, wrong, code) => {
			const alice = await createUser()
			const confirmation = { password: 'correct horse battery', username: alice.username, ...wrong }

			// oxlint-disable-next-line eslint/new-cap
			const answer = await DELETE(deletion(alice, 'bearer', JSON.stringify(confirmation)))

			expect(answer.status).toBe(400)
			expect(await answer.json()).toMatchObject({ error: { code } })
			expect(stored(alice.id)).toBeDefined()
		})

		it.each([
			['no body', ''],
			['a body without the confirmation', '{}'],
			['a JSON body that is not an object', 'null'],
		])('keeps the account and answers 400 for %s', async (_name, body) => {
			const alice = await createUser()

			// oxlint-disable-next-line eslint/new-cap
			const answer = await DELETE(deletion(alice, 'bearer', body))

			expect(answer.status).toBe(400)
			expect(stored(alice.id)).toBeDefined()
		})

		it('never reads a form body', async () => {
			const alice = await createUser()

			const form = new URLSearchParams({
				password: 'correct horse battery',
				username: alice.username,
			})

			// oxlint-disable-next-line eslint/new-cap
			const answer = await DELETE(deletion(alice, 'cookie', form.toString()))

			expect(answer.status).toBe(400)
			expect(stored(alice.id)).toBeDefined()
		})
	})
})

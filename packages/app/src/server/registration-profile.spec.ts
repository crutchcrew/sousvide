import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { createTestDb } from '#tests/setup/db'
import { fakePasswordHashing } from '#tests/setup/password'

import { register } from './auth'
import { usersTable } from './db/schema/users'

describe('registration profile fields', () => {
	/* These tests are not about password hashing; real argon2id on every call would dominate their runtime. */
	let restorePasswordHashing: () => void

	beforeAll(() => {
		restorePasswordHashing = fakePasswordHashing()
	})

	afterAll(() => {
		restorePasswordHashing()
	})

	const plainPassword = 'correct horse battery'

	it('stores normalized display name and email, and permits multiple omitted emails', async () => {
		const { db, sqlite } = createTestDb()
		const options = { mode: 'open', database: db } as const

		expect(
			await register('named_user', plainPassword, {
				...options,
				displayName: ' Jose\u0301  Smith ',
				email: ' Person+Tag@EXAMPLE.com ',
			}),
		).toMatchObject({ displayName: 'José Smith', email: 'person+tag@example.com' })
		expect(await register('unnamed_one', plainPassword, options)).toMatchObject({
			displayName: null,
			email: null,
		})
		expect(
			await register('unnamed_two', plainPassword, { ...options, displayName: ' ', email: ' ' }),
		).toMatchObject({ displayName: null, email: null })
		sqlite.close()
	})

	it('duplicate emails are field errors, including simultaneous differently cased registrations', async () => {
		const { db, sqlite } = createTestDb()
		const options = { mode: 'open', database: db } as const

		const results = await Promise.all([
			register('email_one', plainPassword, { ...options, email: 'Person@EXAMPLE.com' }),
			register('email_two', plainPassword, { ...options, email: ' person@example.com ' }),
		])

		expect(results).toContain('EMAIL_IS_ALREADY_TAKEN')
		expect(db.select().from(usersTable).all()).toHaveLength(1)
		expect(
			await register('email_three', plainPassword, { ...options, email: 'PERSON@example.com' }),
		).toBe('EMAIL_IS_ALREADY_TAKEN')
		sqlite.close()
	})

	it('rejects invalid profile fields before creating the account', async () => {
		const { db, sqlite } = createTestDb()
		const options = { mode: 'open', database: db } as const

		expect(
			await register('bad_email', plainPassword, { ...options, email: 'bad@-example.com' }),
		).toBe('INVALID_EMAIL')
		expect(
			await register('bad_name', plainPassword, { ...options, displayName: 'bad\nname' }),
		).toBe('INVALID_DISPLAY_NAME')
		expect(
			await register('long_name', plainPassword, { ...options, displayName: 'a'.repeat(51) }),
		).toBe('INVALID_DISPLAY_NAME')
		expect(db.select().from(usersTable).all()).toHaveLength(0)
		sqlite.close()
	})
})

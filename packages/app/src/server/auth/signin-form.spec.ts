import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from 'bun:test'

import { eq } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import * as auth from '../auth'
import { db } from '../db'
import { DEFAULT_PREFERENCES, usersTable } from '../db/schema/users'
import { PasswordBusyError } from '../password-work'
import { submitSignInForm } from './signin-form'

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12)

const password = 'correct horse battery'

const unfinished = `signin_new_${suffix}`

const finished = `signin_done_${suffix}`

async function signIn(
	username: string,
	address: string,
	options: { next?: string; password?: string } = {},
) {
	const request = new Request('http://localhost/signin', {
		method: 'POST',
		body: new URLSearchParams(
			options.next === undefined
				? { username, password: options.password ?? password }
				: { username, password: options.password ?? password, next: options.next },
		),
	})

	const result = await submitSignInForm({
		request,
		clientAddress: address,
		cookies: cookiesStub(),
	})

	return result
}

describe('submitSignInForm', () => {
	beforeAll(async () => {
		const passwordHash = `$fake$${JSON.stringify(password)}`

		await userRowFactory.transient({ db }).create({ username: unfinished, passwordHash })
		await userRowFactory.transient({ db }).create({
			username: finished,
			passwordHash,
			preferences: { ...DEFAULT_PREFERENCES, onboarded: true },
		})
	})

	beforeEach(() => {
		fakePasswordHashing()
	})

	afterEach(() => {
		mock.restore()
	})

	afterAll(() => {
		for (const username of [unfinished, finished]) {
			db.delete(usersTable).where(eq(usersTable.username, username)).run()
		}
	})

	describe('with an incorrect password', () => {
		it('fails with 401 and the username to show again, never the password', async () => {
			const result = await signIn(unfinished, '198.51.100.56', { password: 'wrong password' })

			expect(result).toEqual({
				ok: false,
				error: 'INVALID_USERNAME_OR_PASSWORD',
				status: 401,
				username: unfinished,
				next: '/',
			})
		})
	})

	describe('the welcome flow', () => {
		it('starts again for an account that never finished or skipped it, keeping where it was headed', async () => {
			const home = await signIn(unfinished, '198.51.100.51')
			const watch = await signIn(unfinished, '198.51.100.52', { next: '/watch?v=abc' })

			expect(home).toEqual({ ok: true, redirect: '/welcome' })
			expect(watch).toEqual({ ok: true, redirect: '/welcome?next=%2Fwatch%3Fv%3Dabc' })
		})

		it('never shows again once it was finished or skipped', async () => {
			const home = await signIn(finished, '198.51.100.53')
			const watch = await signIn(finished, '198.51.100.54', { next: '/watch?v=abc' })

			expect(home).toEqual({ ok: true, redirect: '/' })
			expect(watch).toEqual({ ok: true, redirect: '/watch?v=abc' })
		})
	})

	describe('when the password queue is full', () => {
		beforeEach(() => {
			spyOn(auth, 'signIn').mockRejectedValue(new PasswordBusyError())
		})

		it('fails with 503 and Retry-After instead of the welcome flow', async () => {
			const result = await signIn(unfinished, '198.51.100.55')

			expect(result).toEqual({
				ok: false,
				error: 'SERVER_BUSY',
				status: 503,
				retryAfter: 2,
				username: unfinished,
				next: '/',
			})
		})
	})

	describe('with a body over the cap', () => {
		it('fails with 413 without reading it', async () => {
			const request = new Request('http://localhost/signin', {
				method: 'POST',
				body: new URLSearchParams({ username: unfinished, password: 'x'.repeat(20_000) }),
			})

			const result = await submitSignInForm({
				request,
				clientAddress: '198.51.100.57',
				cookies: cookiesStub(),
			})

			expect(result).toMatchObject({ ok: false, error: 'BODY_TOO_LARGE', status: 413 })
		})
	})
})

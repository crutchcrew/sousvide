import { afterAll, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import { eq } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import { db } from '../db'
import { usersTable } from '../db/schema/users'
import { rateLimiterSize } from '../limits'
import { createSignInBackoff, type SignInBackoff, type SignInReservation } from '../signin-backoff'
import { submitSignInForm } from './signin-form'

async function signIn(fields: Record<string, string>, address: string) {
	const request = new Request('http://localhost/signin', {
		method: 'POST',
		body: new URLSearchParams(fields),
	})

	const result = await submitSignInForm({
		request,
		clientAddress: address,
		cookies: cookiesStub(),
	})

	return result
}

async function failedSignIn(username: string, address: string) {
	const result = await signIn({ username, password: 'wrong-password' }, address)

	return result
}

/* Attempts must run in order: the limiter counts them. */
async function attemptsInOrder(
	usernames: string[],
	address: string,
): Promise<Awaited<ReturnType<typeof failedSignIn>>[]> {
	if (usernames.length === 0) {
		return []
	}

	const [username, ...rest] = usernames
	const first = await failedSignIn(username, address)
	const later = await attemptsInOrder(rest, address)

	return [first, ...later]
}

/* The backoff admits an attempt with a reservation and refuses one with the seconds to wait. */
function reserve(backoff: SignInBackoff, username: string, client: string): SignInReservation {
	const reservation = backoff.reserve(username, client)

	if (!(reservation instanceof Object)) {
		throw new TypeError(`Expected a reservation, got a ${reservation} s wait`)
	}

	return reservation
}

describe('sign-in limits', () => {
	let now = 1_000_000

	const owner = `owner_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

	beforeAll(async () => {
		spyOn(Date, 'now').mockImplementation(() => now)
		await userRowFactory.transient({ db }).create({ username: owner })

		/* These tests are not about password hashing; real argon2id on every call would dominate their runtime. */
		fakePasswordHashing()
	})

	afterAll(() => {
		db.delete(usersTable).where(eq(usersTable.username, owner)).run()
		mock.restore()
	})

	describe('sign-in reservations', () => {
		it('counts pending attempts and completed failures together, then doubles cooldowns', () => {
			let time = 1_000_000
			const backoff = createSignInBackoff(() => time)

			const pending = Array.from({ length: 10 }, () => reserve(backoff, 'unknown-user', 'a'))
			expect(backoff.reserve('unknown-user', 'a')).toBe(30)
			pending[0].failure()
			expect(backoff.reserve('unknown-user', 'a')).toBe(30)

			for (const attempt of pending.slice(1)) {
				attempt.failure()
				attempt.release()
			}

			expect(backoff.retryAfter('unknown-user', 'a')).toBe(30)

			let wait = 30

			for (const delay of [60, 120, 240, 480, 900]) {
				time += wait * 1000
				const attempt = reserve(backoff, 'unknown-user', 'a')
				expect(backoff.reserve('unknown-user', 'a')).toBe(30)
				attempt.failure()
				expect(backoff.retryAfter('unknown-user', 'a')).toBe(delay)
				wait = delay
			}

			time += 15 * 60_000
			reserve(backoff, 'unknown-user', 'a').failure()
			expect(backoff.retryAfter('unknown-user', 'a')).toBeNull()
		})

		it('releases unexpected errors and resets on success without reviving stale attempts', () => {
			const backoff = createSignInBackoff()
			const first = reserve(backoff, 'user', 'a')
			first.release()
			first.release()
			expect(backoff.size).toBe(0)
			const stale = reserve(backoff, 'user', 'a')
			const success = reserve(backoff, 'user', 'a')
			success.success()
			success.release()
			const fresh = reserve(backoff, 'user', 'a')
			stale.failure()
			fresh.release()
			expect(backoff.size).toBe(0)
		})

		it('a lockout from one client does not block another', () => {
			const backoff = createSignInBackoff(() => 1_000_000)

			for (let i = 0; i < 10; i += 1) {
				reserve(backoff, 'victim', 'a').failure()
			}

			expect(backoff.reserve('victim', 'a')).toBe(30)
			expect(backoff.reserve('victim', 'b')).toBeObject()
		})

		it('slows a heavily attacked username to one attempt per 5 s, except for clients that signed in before', () => {
			let time = 1_000_000

			const backoff = createSignInBackoff(() => time)

			reserve(backoff, 'victim', 'owner').success()

			// 100 failures spread over many clients, none reaching the per-client threshold.
			for (let i = 0; i < 100; i += 1) {
				reserve(backoff, 'victim', `bot${i}`).failure()
			}

			expect(backoff.reserve('victim', 'stranger')).toBeObject()
			expect(backoff.reserve('victim', 'stranger2')).toBe(5)
			time += 2000
			expect(backoff.reserve('victim', 'stranger3')).toBe(3)
			// The returning owner is never slowed.
			expect(backoff.reserve('victim', 'owner')).toBeObject()
			expect(backoff.reserve('victim', 'owner')).toBeObject()
			// Other usernames are unaffected, and the slowdown ends with the window.
			expect(backoff.reserve('other', 'stranger3')).toBeObject()
			time += 5000
			expect(backoff.reserve('victim', 'stranger3')).toBeObject()
			time += 15 * 60_000
			expect(backoff.reserve('victim', 'stranger4')).toBeObject()
			expect(backoff.reserve('victim', 'stranger5')).toBeObject()
		})

		it('does not slow failures spread across separate 15-minute windows', () => {
			let time = 1_000_000
			const backoff = createSignInBackoff(() => time)

			for (let i = 0; i < 100; i += 1) {
				reserve(backoff, 'victim', `bot${i}`).failure()
				time += 10 * 60_000
			}

			expect(backoff.reserve('victim', 'stranger')).toBeObject()
		})
	})

	describe('sign-in', () => {
		it('rejects the 6th attempt per minute for one IP and username, not other usernames', async () => {
			const aliceAttempts = await attemptsInOrder(
				Array.from({ length: 5 }, () => 'alice'),
				'198.51.100.7',
			)

			expect(aliceAttempts).toMatchObject(
				Array.from({ length: 5 }, () => ({ status: 401, username: 'alice' })),
			)

			const aliceLimitedAttempt = await failedSignIn('alice', '198.51.100.7')
			expect(aliceLimitedAttempt).toMatchObject({
				error: 'RATE_LIMITED',
				status: 429,
				retryAfter: 12,
				username: 'alice',
			})

			const bobAttempt = await failedSignIn('bob', '198.51.100.7')
			expect(bobAttempt).toMatchObject({ status: 401, username: 'bob' })

			now += 12_000
			const aliceRetryAttempt = await failedSignIn('alice', '198.51.100.7')
			expect(aliceRetryAttempt).toMatchObject({ status: 401, username: 'alice' })
		})
	})

	describe('sign-in rejections', () => {
		it('allocate no per-username buckets once the IP is limited', async () => {
			await attemptsInOrder(
				Array.from({ length: 30 }, (_, i) => `user${i}`),
				'198.51.100.9',
			)

			const size = rateLimiterSize()

			const otherAttempts = await attemptsInOrder(
				Array.from({ length: 100 }, (_, i) => `other${i}`),
				'198.51.100.9',
			)

			expect(otherAttempts).toMatchObject(
				Array.from({ length: 100 }, () => ({ error: 'RATE_LIMITED', status: 429, username: '' })),
			)
			expect(rateLimiterSize()).toBe(size)
		})
	})
})

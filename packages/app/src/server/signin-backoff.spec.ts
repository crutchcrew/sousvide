import { describe, expect, it } from 'bun:test'

import { createSignInBackoff, type SignInBackoff, type SignInReservation } from './signin-backoff'

const NOW = 1_000_000

function admit(backoff: SignInBackoff, username: string, client: string): SignInReservation {
	const attempt = backoff.reserve(username, client)

	if (!(attempt instanceof Object)) {
		throw new TypeError(`Expected ${username} to be admitted, told to wait ${attempt} s`)
	}

	return attempt
}

describe('sign-in backoff capacity', () => {
	it('stays within its cap and refuses new pairs instead of evicting active ones', () => {
		const backoff = createSignInBackoff(() => NOW, 2)
		const first = admit(backoff, 'first', 'a')
		const second = admit(backoff, 'second', 'a')
		expect(backoff.reserve('third', 'a')).toBeNumber()
		expect(backoff.size).toBe(2)
		first.failure()
		expect(backoff.size).toBe(2)
		second.release()
		expect(backoff.size).toBe(1)
	})

	it('a full username table rejects attempts without adding a pair entry', () => {
		const backoff = createSignInBackoff(() => NOW, 2)
		admit(backoff, 'first', 'a').failure()
		admit(backoff, 'second', 'a').failure()
		backoff.reset('first', 'a')
		expect(backoff.size).toBe(1)
		expect(backoff.reserve('third', 'a')).toBe(5)
		expect(backoff.size).toBe(1)
		expect(backoff.reserve('fourth', 'b')).toBe(5)
		expect(backoff.size).toBe(1)
		admit(backoff, 'first', 'b').release()
		expect(backoff.size).toBe(1)
	})

	it('a flood of distinct clients does not reset an active lockout', () => {
		const backoff = createSignInBackoff(() => NOW, 50)

		for (let i = 0; i < 10; i += 1) {
			backoff.recordFailure('victim', 'attacker')
		}

		expect(backoff.retryAfter('victim', 'attacker')).toBe(30)

		for (let i = 0; i < 1000; i += 1) {
			const attempt = backoff.reserve('flood', `client-${i}`)

			if (attempt instanceof Object) {
				attempt.failure()
			}
		}

		expect(backoff.size).toBeLessThanOrEqual(50)
		expect(backoff.retryAfter('victim', 'attacker')).toBe(30)
		expect(backoff.reserve('victim', 'attacker')).toBe(30)
	})

	it('a flood of distinct usernames fails closed for new pairs instead of evicting counts', () => {
		const backoff = createSignInBackoff(() => NOW, 20)

		for (let i = 0; i < 100; i += 1) {
			backoff.recordFailure('target', `c${i % 3}`)
		}

		for (let i = 0; i < 500; i += 1) {
			backoff.recordFailure(`other-${i}`, 'x')
		}

		expect(backoff.size).toBeLessThanOrEqual(20)
		expect(backoff.reserve('brand-new', 'stranger')).toBeNumber()
	})

	it('takes new pairs again once the active ones go idle', () => {
		let time = NOW
		const backoff = createSignInBackoff(() => time, 1)
		backoff.recordFailure('a', 'x')
		expect(backoff.reserve('b', 'x')).toBeNumber()
		time += 16 * 60_000
		expect(backoff.reserve('b', 'x')).toBeObject()
	})
})

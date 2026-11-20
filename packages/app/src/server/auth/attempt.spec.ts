import { describe, expect, it, spyOn } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import * as auth from '../auth'
import { PasswordBusyError } from '../password-work'
import { attemptSignIn } from './attempt'

const { db } = createTestDb()

describe('attempt', () => {
	it('the shared attempt normalizes usernames and returns authenticated users', async () => {
		const owner = await userRowFactory.transient({ db }).create()
		const signIn = spyOn(auth, 'signIn').mockResolvedValue(owner)

		try {
			expect(
				await attemptSignIn({
					username: '  ALICE  ',
					password: 'secret',
					request: new Request('http://localhost/login'),
					clientAddress: '192.0.2.91',
				}),
			).toEqual({ status: 'ok', user: owner })
			expect(signIn).toHaveBeenCalledWith('alice', 'secret')
		} finally {
			signIn.mockRestore()
		}
	})

	it('reports busy, not a failed attempt, when the password queue is full', async () => {
		const signIn = spyOn(auth, 'signIn').mockRejectedValue(new PasswordBusyError())
		const failed = spyOn(auth, 'logFailedSignIn')

		try {
			expect(
				await attemptSignIn({
					username: 'alice',
					password: 'secret',
					request: new Request('http://localhost/login'),
					clientAddress: '192.0.2.92',
				}),
			).toEqual({ status: 'busy', retryAfter: 2 })
			expect(failed).not.toHaveBeenCalled()
		} finally {
			signIn.mockRestore()
			failed.mockRestore()
		}
	})
})

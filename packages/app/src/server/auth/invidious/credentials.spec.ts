import { describe, expect, it, mock } from 'bun:test'

import { userFactory, userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import type { attemptSignIn } from '../attempt'
import type { apiTokens } from './api-tokens'
import { createBasicAuth } from './basic-cache'
import { parseBasic, resolveCredentials } from './credentials'

function header(value: string): string {
	return `Basic ${new TextEncoder().encode(value).toBase64()}`
}

const { db } = createTestDb()

describe('credentials', () => {
	it('Basic parses UTF-8, normalizes usernames, preserves colons in passwords and bounds inputs', () => {
		expect(parseBasic(header(' ALICE :päss:word'))).toEqual({
			username: 'alice',
			password: 'päss:word',
		})

		for (const invalid of [
			'Basic !!!',
			header('no-colon'),
			header(`a:${'x'.repeat(1025)}`),
			'Bearer a',
		]) {
			expect(parseBasic(invalid)).toBeNull()
		}
	})

	it('invalid Bearer takes precedence over SID and Basic and suppresses browser fallback', async () => {
		const tokenResolver = mock<typeof apiTokens.resolve>().mockReturnValue(null)

		const basicResolver = mock<ReturnType<typeof createBasicAuth>['resolve']>().mockResolvedValue(
			userFactory.build(),
		)

		const result = await resolveCredentials(
			new Request('https://local.test/api/v1/auth/feed', {
				headers: { Authorization: 'Bearer invalid', Cookie: 'SID=other' },
			}),
			'192.0.2.92',
			{ tokenResolver, basicResolver },
		)

		expect(result).toEqual({ present: true, user: null, apiToken: null, sessionId: null })
		expect(tokenResolver.mock.calls).toEqual([['invalid']])
		expect(basicResolver).not.toHaveBeenCalled()
	})

	it('Basic caches negative results for 60 seconds and shares in-flight attempts', async () => {
		let now = Date.now()

		const attempt = mock<typeof attemptSignIn>().mockResolvedValue({
			status: 'invalid',
			error: 'INVALID_USERNAME_OR_PASSWORD',
		})

		const basic = createBasicAuth({ key: (raw) => raw, now: () => now, attempt })

		const request = new Request('https://local.test/api/v1/auth/feed', {
			headers: { Authorization: header('unknown:wrong') },
		})

		await Promise.all([basic.resolve(request, '192.0.2.93'), basic.resolve(request, '192.0.2.93')])
		await basic.resolve(request, '192.0.2.93')
		expect(attempt).toHaveBeenCalledTimes(1)
		now += 60_000
		await basic.resolve(request, '192.0.2.93')
		expect(attempt).toHaveBeenCalledTimes(2)
	})

	it('Basic positive results expire and purge by user', async () => {
		let now = Date.now()

		const owner = await userRowFactory.transient({ db }).create()
		const user = userFactory.build({ id: owner.id })
		const attempt = mock<typeof attemptSignIn>().mockResolvedValue({ status: 'ok', user: owner })

		const basic = createBasicAuth({
			key: (raw) => raw,
			attempt,
			userLoader: () => user,
			now: () => now,
		})

		const request = new Request('https://local.test/vi/id/default.jpg', {
			headers: { Authorization: header('alice:password') },
		})

		await basic.resolve(request, '192.0.2.94')
		await basic.resolve(request, '192.0.2.94')
		expect(attempt).toHaveBeenCalledTimes(1)
		basic.deleteUser(owner.id)
		await basic.resolve(request, '192.0.2.94')
		expect(attempt).toHaveBeenCalledTimes(2)
		now += 5 * 60_000
		await basic.resolve(request, '192.0.2.94')
		expect(attempt).toHaveBeenCalledTimes(3)
	})
})

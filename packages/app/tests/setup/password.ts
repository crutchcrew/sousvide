import { password } from 'bun'
import { spyOn } from 'bun:test'

/* The fake "hash" of a password; the awaited value keeps the mocks asynchronous like the real API. */
async function fakeHash(plain: Parameters<typeof password.hash>[0]): Promise<string> {
	const serialized = await Promise.resolve(JSON.stringify(plain))

	return `$fake$${serialized}`
}

/*
 * Replaces argon2id with a reversible fake so tests that are not about hashing don't pay for it
 * on every register or sign-in. Call the returned function to restore the real implementation.
 */
export function fakePasswordHashing(): () => void {
	const hash = spyOn(password, 'hash').mockImplementation(fakeHash)

	const verify = spyOn(password, 'verify').mockImplementation(
		async (plain, stored) => stored === (await fakeHash(plain)),
	)

	return () => {
		hash.mockRestore()
		verify.mockRestore()
	}
}

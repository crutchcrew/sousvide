import { describe, expect, it } from 'bun:test'

import { createSigner } from './signed-urls'

const now = 1_800_000_000

describe('signed URL factory', () => {
	it('separates JSON claims and signing contexts and supports key rotation', async () => {
		const options = { info: 'test media', maxTtlSeconds: 60, secrets: ['a'.repeat(32)] }
		const signer = await createSigner(options)

		const rotated = await createSigner({
			...options,
			secrets: ['b'.repeat(32), ...options.secrets],
		})

		const other = await createSigner({ ...options, info: 'other media' })
		const claims = { exp: now + 60, values: ['v1', now + 60, 'a|b', 'c'] }
		const sig = signer.sign(claims)
		expect([
			rotated.verify(claims, sig, now),
			signer.verify({ exp: now + 60, values: ['v1', now + 60, 'a', 'b|c'] }, sig, now),
			other.verify(claims, sig, now),
			signer.verify(claims, sig, now + 60),
			signer.verify(
				{ exp: now + 61, values: ['v1', now + 61] },
				signer.sign({ exp: now + 61, values: ['v1', now + 61] }),
				now,
			),
			signer.verify(claims, sig.slice(1), now),
		]).toEqual([true, false, false, false, false, false])
	})
})

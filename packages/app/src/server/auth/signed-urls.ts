import { CryptoHasher } from 'bun'

import { constantTimeEqual } from '../http'
import { deriveKey } from './secrets'

export interface SignedClaims {
	exp: number
	values: readonly (string | number)[]
}

export interface UrlSigner {
	sign: (claims: SignedClaims) => string
	verify: (claims: SignedClaims, signature: string, now: number) => boolean
}

function digest(key: Uint8Array, claims: SignedClaims): string {
	return new CryptoHasher('sha256', key).update(JSON.stringify(claims.values)).digest('base64url')
}

/** Keys are derived once by the owning service; signing the hot path is synchronous. */
export async function createSigner({
	info,
	maxTtlSeconds,
	secrets,
}: {
	info: string
	maxTtlSeconds: number
	secrets: readonly string[]
}): Promise<UrlSigner> {
	const keys = await Promise.all(
		secrets.map(async (secret) => {
			const key = await deriveKey(secret, info)

			return key
		}),
	)

	const first = keys.at(0)

	if (!first) {
		throw new Error('At least one auth secret is required')
	}

	return {
		sign: (claims: SignedClaims): string => digest(first, claims),
		verify(claims: SignedClaims, signature: string, now: number): boolean {
			if (
				!Number.isSafeInteger(claims.exp) ||
				claims.exp <= now ||
				claims.exp > now + maxTtlSeconds ||
				!/^[A-Za-z0-9_-]{43}$/u.test(signature)
			) {
				return false
			}

			let valid = false

			for (const key of keys) {
				valid = constantTimeEqual(signature, digest(key, claims)) || valid
			}

			return valid
		},
	}
}

import { CryptoHasher } from 'bun'

export function hashApiToken(token: string): string {
	return new CryptoHasher('sha256').update(token).digest('hex')
}

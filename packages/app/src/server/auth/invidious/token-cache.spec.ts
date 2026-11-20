import { describe, expect, it } from 'bun:test'

import { createTokenCache } from './token-cache'

const ENTRY = {
	tokenId: 'token',
	userId: 'owner',
	scopes: [':feed'],
	expiresAt: Infinity,
	lastUsedAt: 0,
	absoluteExpiry: null,
}

describe('token-cache', () => {
	it('token cache expires after five minutes without extending TTL on reads', () => {
		let now = 0
		const cache = createTokenCache(() => now)
		cache.set('hash', ENTRY)
		now = 299_999
		expect(cache.get('hash')).toEqual(ENTRY)
		now = 300_000
		expect(cache.get('hash')).toBeNull()
	})

	it('token cache is bounded LRU and can purge a token or every token owned by a user', () => {
		const cache = createTokenCache()

		for (let index = 0; index < 1000; index += 1) {
			cache.set(String(index), ENTRY)
		}

		cache.get('0')
		cache.set('extra', { ...ENTRY, userId: 'other' })
		expect([cache.get('0'), cache.get('1')]).toEqual([ENTRY, null])
		cache.deleteUser('owner')
		expect(cache.get('0')).toBeNull()
		cache.deleteToken('extra')
		expect(cache.get('extra')).toBeNull()
	})
})

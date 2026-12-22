import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { listPartialDenial, listPartialUrl, viewerKey } from './partials'

const aliceUser = userFactory.build({ displayName: 'Alice' })

const bobUser = userFactory.build({ displayName: 'Bob' })

function urlFor(user: typeof aliceUser | null, partial = '/partials/history?cursor=next'): URL {
	return new URL(listPartialUrl(partial, user), 'http://localhost')
}

describe('listPartialDenial', () => {
	it.each([null, aliceUser])('answers the viewer whose page has the link', (user) => {
		expect(listPartialDenial(urlFor(user), user)).toBeNull()
	})

	it('refuses a page rendered for someone else', () => {
		expect(listPartialDenial(urlFor(aliceUser), bobUser)?.status).toBe(409)
		expect(listPartialDenial(urlFor(aliceUser), null)?.status).toBe(409)
		expect(listPartialDenial(urlFor(null), aliceUser)?.status).toBe(409)
	})

	it('refuses a request without a cursor, which would be page one', () => {
		expect(listPartialDenial(urlFor(null, '/partials/history?q=x'), null)?.status).toBe(400)
	})

	it('does not give the account away', () => {
		expect(viewerKey(aliceUser)).not.toContain(aliceUser.id)
	})
})

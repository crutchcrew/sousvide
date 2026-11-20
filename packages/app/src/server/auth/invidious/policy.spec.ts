import { describe, expect, it } from 'bun:test'

import { anonymousDenial } from '../../policy'

describe('policy', () => {
	it('private auth routes return the upstream authentication error before dispatch', async () => {
		const url = new URL('https://local.test/api/v1/auth/feed')

		const response = anonymousDenial({
			url,
			request: new Request(url),
			user: null,
			publicMode: false,
			invidiousApi: true,
		})

		expect([
			response?.status,
			await response?.json(),
			response?.headers.has('WWW-Authenticate'),
		]).toEqual([403, { error: 'Request must be authenticated' }, false])
	})
})

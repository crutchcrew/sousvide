import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import { apiContextStub } from '#tests/setup/astro'

import { version } from '../../../package.json'
import * as auth from '../../server/auth'
import { config } from '../../server/config'
import { GET } from './instance'

describe('GET /api/instance', () => {
	afterEach(() => {
		spyOn(auth, 'registrationState').mockRestore()
	})

	it('answers an anonymous caller with the instance document, never cached', async () => {
		spyOn(auth, 'registrationState').mockReturnValue('first')

		// oxlint-disable-next-line eslint/new-cap
		const answer = await GET(apiContextStub(new Request('http://localhost/api/instance')))

		expect(answer.status).toBe(200)
		expect(answer.headers.get('Cache-Control')).toBe('no-store')
		expect(await answer.json()).toEqual({
			version,
			access: config.sousvideAccess,
			registration: 'open',
			firstAccount: true,
			features: {
				sponsorblock: config.sponsorblockUrl !== '',
				dearrow: config.dearrowUrl !== '',
				dislikes: config.youtubeDislikesEnabled,
				aislist: config.aislist,
				invidiousApi: config.invidiousApi,
				docs: config.publicDocs,
			},
		})
	})
})

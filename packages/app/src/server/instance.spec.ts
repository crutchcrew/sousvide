import { describe, expect, it } from 'bun:test'

import { version } from '../../package.json'
import { config } from './config'
import { instanceDocument } from './instance'

const allOn = {
	...config,
	sousvideAccess: 'private',
	sponsorblockUrl: 'https://sponsor.example',
	dearrowUrl: 'https://dearrow.example',
	youtubeDislikesEnabled: true,
	aislist: true,
	invidiousApi: true,
	publicDocs: true,
} as const

const allOff = {
	...config,
	sousvideAccess: 'public',
	sponsorblockUrl: '',
	dearrowUrl: '',
	youtubeDislikesEnabled: false,
	aislist: false,
	invidiousApi: false,
	publicDocs: false,
} as const

describe('instanceDocument', () => {
	it('reports a private instance with every feature on', () => {
		expect(instanceDocument(allOn, 'invite', '1.2.3')).toEqual({
			version: '1.2.3',
			access: 'private',
			registration: 'invite',
			firstAccount: false,
			features: {
				sponsorblock: true,
				dearrow: true,
				dislikes: true,
				aislist: true,
				invidiousApi: true,
				docs: true,
			},
		})
	})

	it('reports a public instance with every feature off', () => {
		expect(instanceDocument(allOff, 'closed', '0.0.1')).toEqual({
			version: '0.0.1',
			access: 'public',
			registration: 'closed',
			firstAccount: false,
			features: {
				sponsorblock: false,
				dearrow: false,
				dislikes: false,
				aislist: false,
				invidiousApi: false,
				docs: false,
			},
		})
	})

	it('reports the package version by default', () => {
		expect(instanceDocument(allOff, 'closed').version).toBe(version)
	})

	it('reports a fresh instance as open for registration, whatever the mode, with firstAccount', () => {
		expect(instanceDocument(allOff, 'first')).toMatchObject({
			registration: 'open',
			firstAccount: true,
		})
	})
})

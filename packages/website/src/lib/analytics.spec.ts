import { describe, expect, it } from 'bun:test'

import { beaconAttributes } from './analytics'

describe('website analytics', () => {
	it('enables the deferred beacon with the supplied token', () => {
		expect(beaconAttributes('website-test-token')).toEqual({
			defer: true,
			src: 'https://static.cloudflareinsights.com/beacon.min.js',
			'data-cf-beacon': '{"token":"website-test-token"}',
		})
	})

	it('omits the beacon when the token is unset', () => {
		expect(beaconAttributes()).toBeNull()
	})

	it('omits the beacon when the token is empty', () => {
		expect(beaconAttributes('')).toBeNull()
	})
})

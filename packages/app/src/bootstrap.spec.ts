import { describe, expect, it } from 'bun:test'

import { probeNames } from '#/server/canary'
import '#/bootstrap'

describe('bootstrap', () => {
	it('registers every canary probe', () => {
		expect(probeNames()).toEqual([
			'rss',
			'channel',
			'channel-videos',
			'channel-playlists',
			'player',
			'po-token',
			'search',
			'lockups',
		])
	})
})

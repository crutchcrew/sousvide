import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import * as activity from '#/server/playback-activity'
import * as retry from '#/server/youtube-proxy-retry'

import { resolvePlayback } from './resolve'

describe('resolving playback', () => {
	afterEach(() => {
		spyOn(retry, 'retryOnNewAddress').mockRestore()
		spyOn(activity, 'notePlayback').mockRestore()
	})

	it('counts as playback before the first media request', async () => {
		const noted = spyOn(activity, 'notePlayback')
		spyOn(retry, 'retryOnNewAddress').mockImplementation(async () => {
			// Noted before any YouTube request, so a search cannot rotate the address meanwhile.
			expect(noted).toHaveBeenCalledTimes(1)

			throw new Error('stop here')
		})

		expect(await resolvePlayback('dQw4w9WgXcQ').catch(String)).toBe('Error: stop here')
	})
})

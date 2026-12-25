import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { stubFetch } from '#tests/helpers/proxy-rotation'

import { render } from './metrics'
import { createProxyRotation } from './youtube-proxy-rotation'

const HOOK = 'http://proxy.test/rotate'

function respond(factory: () => Response): typeof fetch {
	return stubFetch(async () => factory())
}

function count(result: string): number {
	const line = render()
		.split('\n')
		.find((row) => row.startsWith(`sousvide_youtube_proxy_rotations_total{result="${result}"}`))

	return Number(line?.split(' ').at(-1) ?? 0)
}

describe('YouTube proxy rotation for a search', () => {
	afterEach(() => {
		spyOn(globalThis, 'fetch').mockRestore()
		spyOn(invariant, 'log').mockRestore()
	})

	it('gives searches one of the three rotations', async () => {
		let time = 0
		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('ok')))
		const request = createProxyRotation({ url: HOOK, now: () => time, watching: () => false })

		expect(await request('search', { forSearch: true })).toBe(true)
		time = 60_000
		expect(await request('search', { forSearch: true })).toBe(false)
		expect(await request('playback')).toBe(true)
		time = 120_000
		expect(await request('playback')).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(3)

		time = 1_800_000
		expect(await request('search', { forSearch: true })).toBe(true)
	})

	it('leaves the address alone for a search while someone may be watching, and spends nothing', async () => {
		let time = 0
		let watched = true
		const logged = spyOn(invariant, 'log')
		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('ok')))

		const request = createProxyRotation({
			url: HOOK,
			now: () => time,
			watching: () => watched,
		})

		const skipped = count('skipped')

		expect(await request('search', { forSearch: true })).toBe(false)
		expect(await request('search', { forSearch: true })).toBe(false)
		expect(fetcher).not.toHaveBeenCalled()
		expect(count('skipped')).toBe(skipped + 2)
		expect(logged).toHaveBeenCalledTimes(1)
		expect(logged.mock.calls[0]?.[0]).toContain('someone may be watching')

		// Neither the cooldown nor the search allowance began with the skipped ones.
		watched = false
		expect(await request('search', { forSearch: true })).toBe(true)

		// All three rotations still fit in the window, and the bot check gets its two while someone watches.
		watched = true
		time = 60_000
		expect(await request('bot check')).toBe(true)
		time = 120_000
		expect(await request('bot check')).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(3)
	})
})

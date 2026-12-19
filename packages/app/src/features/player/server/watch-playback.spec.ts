import { describe, expect, it } from 'bun:test'

import { cachedFor } from '#/server/cache'
import { rotateProxy } from '#tests/helpers/proxy-rotation'

import './watch-playback'

describe('watch playback', () => {
	it('forgets a progressive URL when the proxy changes its address', async () => {
		let loads = 0

		async function load(): Promise<{ format: number }> {
			loads += 1

			return { format: loads }
		}

		const key = 'video:progressive:rotated0001'

		expect(await cachedFor(key, () => 60_000, load)).toEqual({ format: 1 })
		expect(await cachedFor(key, () => 60_000, load)).toEqual({ format: 1 })

		await rotateProxy()

		expect(await cachedFor(key, () => 60_000, load)).toEqual({ format: 2 })
	})
})

import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { getDislikeCount } from './dislikes'

describe('getDislikeCount', () => {
	beforeEach(() => {
		spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ dislikes: 42 }))
	})

	afterEach(() => {
		mock.restore()
	})

	it('makes no request when the source is off', async () => {
		expect(await getDislikeCount('offVideo0001', false, 'https://ryd.example.test')).toBeNull()
		expect(fetch).not.toHaveBeenCalled()
	})

	it('asks the configured source for the count', async () => {
		expect(await getDislikeCount('onVideo00001', true, 'https://ryd.example.test')).toBe(42)
		expect(fetch).toHaveBeenCalledTimes(1)
		expect(fetch).toHaveBeenCalledWith(
			'https://ryd.example.test/votes?videoId=onVideo00001',
			expect.anything(),
		)
	})
})

import { describe, expect, it, mock } from 'bun:test'

import { rotateProxy } from '#tests/helpers/proxy-rotation'

import { onOneAddress } from './youtube-proxy-retry'

describe('answers bound to one proxy address', () => {
	it('asks again when the address changed before the answer was complete', async () => {
		const attempt = mock(async () => 'new address')
		attempt.mockImplementationOnce(async () => {
			await rotateProxy()

			return 'old address'
		})

		expect(await onOneAddress(attempt)).toBe('new address')
		expect(attempt).toHaveBeenCalledTimes(2)
	})

	it('asks once otherwise', async () => {
		const attempt = mock(async () => 'answer')

		expect(await onOneAddress(attempt)).toBe('answer')
		expect(attempt).toHaveBeenCalledTimes(1)
	})
})

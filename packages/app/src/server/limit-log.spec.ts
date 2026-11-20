import { describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { logLimit } from './limit-log'

describe('limit log', () => {
	it('throttles each subject and bucket independently for ten seconds', () => {
		const clock = spyOn(Date, 'now').mockReturnValue(100_000)

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		try {
			logLimit('player', 'user:limit-test', 3)
			clock.mockReturnValue(109_999)
			logLimit('player', 'user:limit-test', 2)
			logLimit('proxy-requests', 'user:limit-test', 1)
			logLimit('player', 'user:other-limit-test', 2)
			logLimit('player', 'ip:192.0.2.1', 2)
			logLimit('player', 'client:secret-key', 2)
			clock.mockReturnValue(110_000)
			logLimit('player', 'user:limit-test', 1)
			expect(log.mock.calls).toEqual([
				['[limit] 429 bucket=player subject=user:limit-test retryAfter=3'],
				['[limit] 429 bucket=proxy-requests subject=user:limit-test retryAfter=1'],
				['[limit] 429 bucket=player subject=user:other-limit-test retryAfter=2'],
				['[limit] 429 bucket=player subject=anonymous retryAfter=2'],
				['[limit] 429 bucket=player subject=anonymous retryAfter=2'],
				['[limit] 429 bucket=player subject=user:limit-test retryAfter=1'],
			])
		} finally {
			clock.mockRestore()
			log.mockRestore()
		}
	})
})

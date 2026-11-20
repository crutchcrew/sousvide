import { describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { proxyStreamSlot } from './proxy'
import { logUpstream } from './proxy-logging'
import * as quota from './proxy-quota'

describe('proxy logging', () => {
	it('logs only a normalized upstream route label', () => {
		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		try {
			logUpstream({
				target: new URL('https://rr.googlevideo.com/videoplayback/ip/1.2.3.4/sig/secret?rn=17'),
				status: 400,
				startedAt: performance.now(),
			})
			expect(log.mock.calls[0]?.[1]).toContain('"path":"videoplayback"')
			expect(log.mock.calls[0]?.[1]).not.toContain('secret')
		} finally {
			log.mockRestore()
		}
	})

	it('skips redirects but logs upstream errors', () => {
		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		try {
			const metadata = {
				target: new URL('https://rr.googlevideo.com/videoplayback?rn=17'),
				startedAt: performance.now(),
			}

			logUpstream({ ...metadata, status: 302 })
			expect(log).not.toHaveBeenCalled()
			logUpstream({ ...metadata, status: 502 })
			expect(log).toHaveBeenCalledTimes(1)
		} finally {
			log.mockRestore()
		}
	})

	it('logs stream-cap and daily-byte refusals with distinct buckets', () => {
		const budget = spyOn(quota, 'budgetRetryAfter').mockReturnValue(null)
		const acquire = spyOn(quota, 'acquireStream').mockReturnValue(null)

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		try {
			expect(proxyStreamSlot('user:quota-log-test', true)).toBeInstanceOf(Response)
			budget.mockReturnValue(123)
			expect(proxyStreamSlot('user:quota-log-test', true)).toBeInstanceOf(Response)
			expect(log.mock.calls).toEqual([
				['[limit] 429 bucket=proxy-streams subject=user:quota-log-test retryAfter=1'],
				['[limit] 429 bucket=proxy-daily-bytes subject=user:quota-log-test retryAfter=123'],
			])
		} finally {
			budget.mockRestore()
			acquire.mockRestore()
			log.mockRestore()
		}
	})
})

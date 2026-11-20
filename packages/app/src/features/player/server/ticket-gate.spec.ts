import { describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import * as limits from '#/server/limits'

import { proxyGate } from './ticket-gate'

describe('ticket gate', () => {
	it('logs a proxy request bucket refusal once across repeated 429s', () => {
		const limit = spyOn(limits, 'checkLimits').mockReturnValue(4)

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		const caller = {
			request: new Request('http://localhost'),
			user: null,
			clientAddress: '192.0.2.123',
		}

		try {
			const response = proxyGate(caller)
			expect(response?.status).toBe(429)
			expect(response?.headers.get('retry-after')).toBe('4')
			expect(proxyGate(caller)?.status).toBe(429)
			expect(log.mock.calls).toEqual([
				['[limit] 429 bucket=proxy-requests subject=anonymous retryAfter=4'],
			])
		} finally {
			limit.mockRestore()
			log.mockRestore()
		}
	})
})

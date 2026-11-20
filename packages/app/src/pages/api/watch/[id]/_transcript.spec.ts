import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as ticketGate from '#/features/player/server/ticket-gate'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './transcript'

describe('GET /api/watch/:id/transcript', () => {
	afterEach(() => {
		mock.restore()
	})

	it('answers the rate limit with the native 429 envelope and Retry-After', async () => {
		spyOn(ticketGate, 'playerRetryAfter').mockReturnValue(7)

		const request = new Request('http://localhost/api/watch/dQw4w9WgXcQ/transcript')
		// oxlint-disable-next-line eslint/new-cap
		const response = await GET(apiContextStub(request, { params: { id: 'dQw4w9WgXcQ' } }))

		expect(response.status).toBe(429)
		expect(response.headers.get('Retry-After')).toBe('7')

		expect(await response.json()).toEqual({
			error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later' },
		})
	})
})

import { describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { YoutubeBlockedError } from '#/server/youtube'

import { toUnplayable, UnplayableError } from './resolve'
import { errorResponse, playerLimited } from './route-helpers'
import * as ticketGate from './ticket-gate'

describe('player route helpers', () => {
	describe('player error responses', () => {
		it('maps a bot check to 503 blocked without logging an upstream error', async () => {
			const error = toUnplayable({
				status: 'LOGIN_REQUIRED',
				reason: "Sign in to confirm you're not a bot",
			})

			const log = spyOn(invariant, 'error').mockImplementation(() => {
				/* Suppress expected logs while asserting which failures are reported. */
			})

			try {
				expect(error).toBeInstanceOf(YoutubeBlockedError)
				expect(error).not.toBeInstanceOf(UnplayableError)
				expect(error.message).toBe("Sign in to confirm you're not a bot")
				const response = errorResponse('blockedVid1', error)
				expect(response.status).toBe(503)
				expect(await response.json()).toEqual({ error: 'blocked' })
				expect(response.headers.get('cache-control')).toBe('no-store')
				expect(log).not.toHaveBeenCalled()
			} finally {
				log.mockRestore()
			}
		})

		it('asks for a new address after the bot check, not after an age gate or a private video', () => {
			const gate = toUnplayable(
				{ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' },
				true,
			)

			expect(gate).toBeInstanceOf(YoutubeBlockedError)
			expect(gate).toMatchObject({ botCheck: false })

			expect(
				toUnplayable({ status: 'LOGIN_REQUIRED', reason: 'This video is private' }),
			).toMatchObject({ botCheck: false })

			expect(
				toUnplayable({ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }),
			).toMatchObject({ botCheck: true })
		})

		it.each([
			['Video unavailable', 404],
			['Not available in your country', 451],
		] as const)('preserves unplayable responses for %s', async (reason, status) => {
			const error = toUnplayable({ status: 'ERROR', reason })
			expect(error).toBeInstanceOf(UnplayableError)
			const response = errorResponse('unavailVid1', error)
			expect(response.status).toBe(status)
			expect(await response.json()).toEqual({ error: 'unplayable', reason })
		})

		it('preserves the fallback reason for a missing playability status', () => {
			// oxlint-disable-next-line unicorn/no-useless-undefined -- Exercise a missing optional upstream status.
			expect(toUnplayable(undefined)).toMatchObject({
				name: 'UnplayableError',
				reason: 'This video is unavailable',
				status: 404,
			})
		})

		it('preserves 502 and error logging for unexpected upstream failures', async () => {
			const error = new Error('Network failed')

			const log = spyOn(invariant, 'error').mockImplementation(() => {
				/* Suppress expected logs while asserting which failures are reported. */
			})

			try {
				const response = errorResponse('upstreamVid', error)
				expect(response.status).toBe(502)
				expect(await response.json()).toEqual({ error: 'upstream' })
				expect(log).toHaveBeenCalledWith('[player]', 'upstreamVid', error)
			} finally {
				log.mockRestore()
			}
		})
	})

	it('logs the player bucket when returning 429', () => {
		const limit = spyOn(ticketGate, 'playerRetryAfter').mockReturnValue(6)

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics. */
		})

		const caller = {
			request: new Request('http://localhost'),
			user: null,
			clientAddress: '192.0.2.124',
		}

		try {
			const response = playerLimited(caller)
			expect(response?.status).toBe(429)
			expect(response?.headers.get('retry-after')).toBe('6')
			expect(log.mock.calls).toEqual([['[limit] 429 bucket=player subject=anonymous retryAfter=6']])
		} finally {
			limit.mockRestore()
			log.mockRestore()
		}
	})
})

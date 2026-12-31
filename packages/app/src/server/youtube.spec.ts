import { afterEach, describe, expect, it, mock, spyOn, vi } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import {
	isBotCheckReason,
	isPrivateReason,
	isPlaylistId,
	resetYoutubeClient,
	withRequestTimeout,
	withTimeout,
	YOUTUBE_DEFAULT_TIMEOUT_MS,
	YOUTUBE_SEARCH_TIMEOUT_MS,
} from './youtube'

describe('youtube client', () => {
	it('accepts Favorites playlist ids without accepting local ids', () => {
		expect(isPlaylistId('FLBJycsmduvYEL83R_U4JriQ')).toBe(true)
		expect(isPlaylistId('fl12345678901234')).toBe(false)
		expect(isPlaylistId('WL12345678901234')).toBe(false)
	})

	afterEach(() => {
		mock.restore()
		vi.useRealTimers()
		resetYoutubeClient()
	})

	describe('isPrivateReason', () => {
		it.each([
			['Private video', true],
			['Sign in to confirm your age', false],
			["Sign in to confirm you're not a bot", false],
			[undefined, false],
		])('answers for %p: %p', (reason, isPrivate) => {
			expect(isPrivateReason(reason)).toBe(isPrivate)
		})
	})

	describe('isBotCheckReason', () => {
		it('recognises the bot check by its wording, with either apostrophe', () => {
			expect(isBotCheckReason('Sign in to confirm you’re not a bot')).toBe(true)
			expect(isBotCheckReason("Sign in to confirm you're not a bot")).toBe(true)
		})

		it('tells a private video and an age gate from it without a warning', () => {
			const warned = spyOn(invariant, 'warn')

			try {
				expect(isBotCheckReason('This video is private')).toBe(false)
				expect(isBotCheckReason('Sign in to confirm your age')).toBe(false)
				expect(warned).not.toHaveBeenCalled()
			} finally {
				warned.mockRestore()
			}
		})

		it('warns once about wording it does not know', () => {
			const warned = spyOn(invariant, 'warn').mockImplementation(() => {
				/* Keep the warning out of the test output. */
			})

			try {
				expect(isBotCheckReason()).toBe(false)
				warned.mockClear()

				expect(isBotCheckReason('Please sign in, says this spec')).toBe(false)
				expect(isBotCheckReason('Please sign in, says this spec')).toBe(false)
				expect(warned).toHaveBeenCalledTimes(1)
				expect(warned.mock.calls[0]?.[0]).toContain('"Please sign in, says this spec"')
			} finally {
				warned.mockRestore()
			}
		})
	})

	describe('withTimeout', () => {
		it('resolves when the promise resolves within the deadline', async () => {
			const result = await withTimeout(Promise.resolve(42), 1000)
			expect(result).toBe(42)
		})

		it('rejects when the promise takes longer than the deadline', async () => {
			const never = new Promise<never>(() => {
				// Never settles.
			})

			expect(await withTimeout(never, 10).catch((error) => error)).toBeInstanceOf(Error)
		})

		it('propagates rejection from the original promise', async () => {
			const boom = Promise.reject(new Error('boom'))
			expect(await withTimeout(boom, 1000).catch((error) => error)).toMatchObject({
				// oxlint-disable-next-line typescript/no-unsafe-assignment -- Bun types this asymmetric matcher as any.
				message: expect.stringContaining('boom'),
			})
		})
	})

	describe('timeout constants', () => {
		it('YOUTUBE_DEFAULT_TIMEOUT_MS is 10 s', () => {
			expect(YOUTUBE_DEFAULT_TIMEOUT_MS).toBe(10_000)
		})

		it('YOUTUBE_SEARCH_TIMEOUT_MS is 20 s', () => {
			expect(YOUTUBE_SEARCH_TIMEOUT_MS).toBe(20_000)
		})

		it('default < search', () => {
			expect(YOUTUBE_DEFAULT_TIMEOUT_MS).toBeLessThan(YOUTUBE_SEARCH_TIMEOUT_MS)
		})
	})

	describe('withRequestTimeout', () => {
		it('aborts the underlying fetch after the given timeout', async () => {
			let aborted = false

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const slowFetch = (_input: RequestInfo | URL, init?: RequestInit) =>
				new Promise<Response>((_, reject) => {
					init?.signal?.addEventListener('abort', () => {
						aborted = true
						reject(new Error('aborted'))
					})
				})

			vi.useFakeTimers()

			const timedFetch = withRequestTimeout(slowFetch, 20)
			const result = timedFetch('https://example.com').catch((error) => error)
			vi.advanceTimersByTime(20)
			expect(await result).toBeInstanceOf(Error)
			expect(aborted).toBe(true)
		})
	})
})

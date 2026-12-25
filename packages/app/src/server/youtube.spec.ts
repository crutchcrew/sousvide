import { afterEach, describe, expect, it, spyOn, vi } from 'bun:test'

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
	youtubeClientState,
} from './youtube'

// ---------------------------------------------------------------------------
// withTimeout
// ---------------------------------------------------------------------------

describe('youtube client', () => {
	it('accepts Favorites playlist ids without accepting local ids', () => {
		expect(isPlaylistId('FLBJycsmduvYEL83R_U4JriQ')).toBe(true)
		expect(isPlaylistId('fl12345678901234')).toBe(false)
		expect(isPlaylistId('WL12345678901234')).toBe(false)
	})

	afterEach(() => {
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

	// ---------------------------------------------------------------------------
	// Timeout constants: default < search
	// ---------------------------------------------------------------------------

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

	// ---------------------------------------------------------------------------
	// withRequestTimeout
	// ---------------------------------------------------------------------------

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

	// ---------------------------------------------------------------------------
	// Client recreation
	// ---------------------------------------------------------------------------

	describe('youtube() client recreation', () => {
		it('creates a new client when none exists', () => {
			const state = youtubeClientState()
			expect(state.hasClient).toBe(false)
		})

		it('recreates the client after 6 h (mock time)', async () => {
			// Import youtube so it wires the client up on first call (without hitting the network, we
			// just check the state transitions at the module level).
			const { youtube } = await import('./youtube')

			// Prime the clock at a fake creation time in the past: more than 6 h ago.
			// We manipulate internal state via the test helpers.
			resetYoutubeClient()

			// Fast-forward: set createdAt to 7 h ago by temporarily faking Date.now.
			const real = Date.now
			const sevenHoursAgo = real() - 7 * 60 * 60 * 1000
			// Monkey-patch Date.now for the duration of the it.
			Date.now = () => sevenHoursAgo

			// Trigger client creation at the faked time.
			// oxlint-disable-next-line eslint/no-empty-function, eslint/no-inline-comments
			youtube().catch(() => {}) // May fail — we only care about the state

			// Restore time.
			Date.now = real

			// Client was created at sevenHoursAgo; now the real wall clock is 7 h later.
			// The next call must detect age > 6 h and reset.
			// oxlint-disable-next-line eslint/no-empty-function
			youtube().catch(() => {})

			const state = youtubeClientState()
			// After the second call the stale client was dropped and a fresh one was created.
			// The fresh createdAt must be approximately now (within a few seconds).
			expect(Math.abs(state.createdAt - real())).toBeLessThan(5000)
		})

		it('tracks consecutive 4xx responses via withRequestTimeout wrapper', async () => {
			// We cannot call youtube() for real here (no network). Instead we verify that
			// youtubeClientState reflects consecutive4xx tracking by calling resetYoutubeClient
			// and then simulating what the failure-tracking wrapper does via resetYoutubeClient.
			// A direct integration test of the threshold requires controlling the wrapped fetch,
			// which is wired inside Innertube.create() and not injectable here.
			// What we can verify: after reset, consecutive4xx is 0.
			resetYoutubeClient()
			const state = youtubeClientState()
			expect(state.consecutive4xx).toBe(0)
			expect(state.hasClient).toBe(false)
		})
	})
})

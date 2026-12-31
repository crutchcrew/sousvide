import { afterEach, describe, expect, it, mock, spyOn, vi } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { Innertube } from 'youtubei.js'

import {
	createClientHolder,
	isBotCheckReason,
	isPrivateReason,
	isPlaylistId,
	resetYoutubeClient,
	withRequestTimeout,
	withTimeout,
	YOUTUBE_DEFAULT_TIMEOUT_MS,
	YOUTUBE_SEARCH_TIMEOUT_MS,
} from './youtube'

const localOptions = {
	generate_session_locally: true,
	retrieve_player: false,
	retrieve_innertube_config: false,
}

const oldClient = await Innertube.create(localOptions)

const newClient = await Innertube.create(localOptions)

const maxAge = 6 * 60 * 60 * 1000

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

	describe('client holder', () => {
		it('returns the aged client immediately and swaps when the replacement is ready', async () => {
			vi.useFakeTimers()
			const replacement = Promise.withResolvers<Innertube>()

			const create = spyOn(Innertube, 'create')
				.mockResolvedValueOnce(oldClient)
				.mockReturnValueOnce(replacement.promise)

			const holder = createClientHolder(localOptions)
			await holder.get()
			const originalState = holder.state()
			vi.advanceTimersByTime(maxAge + 1)
			expect(await holder.get()).toBe(oldClient)
			expect(holder.state()).toEqual(originalState)
			expect(create).toHaveBeenCalledTimes(2)
			replacement.resolve(newClient)
			await replacement.promise
			expect(await holder.get()).toBe(newClient)
			expect(holder.state().createdAt).toBe(Date.now())
		})

		it('keeps the aged client after a failed refresh and waits before retrying', async () => {
			vi.useFakeTimers()
			spyOn(invariant, 'warn').mockImplementation(() => {
				/* Keep the expected warning out of the test output. */
			})
			const replacement = Promise.withResolvers<Innertube>()

			const create = spyOn(Innertube, 'create')
				.mockResolvedValueOnce(oldClient)
				.mockReturnValueOnce(replacement.promise)
				.mockResolvedValueOnce(newClient)

			const holder = createClientHolder(localOptions)
			await holder.get()
			vi.advanceTimersByTime(maxAge + 1)
			expect(await holder.get()).toBe(oldClient)
			replacement.reject(new Error('offline'))
			await replacement.promise.catch(() => null)
			expect(await holder.get()).toBe(oldClient)
			expect(await holder.get()).toBe(oldClient)
			expect(create).toHaveBeenCalledTimes(2)
			vi.advanceTimersByTime(30_000)
			expect(await holder.get()).toBe(oldClient)
			expect(await holder.get()).toBe(newClient)
			expect(create).toHaveBeenCalledTimes(3)
		})

		it('discards a background build after reset even if a fresh build has started', async () => {
			vi.useFakeTimers()
			const replacement = Promise.withResolvers<Innertube>()
			const fresh = Promise.withResolvers<Innertube>()
			spyOn(Innertube, 'create')
				.mockResolvedValueOnce(oldClient)
				.mockReturnValueOnce(replacement.promise)
				.mockReturnValueOnce(fresh.promise)
			const holder = createClientHolder(localOptions)
			await holder.get()
			vi.advanceTimersByTime(maxAge + 1)
			await holder.get()
			holder.reset()
			expect(holder.state()).toEqual({ hasClient: false, createdAt: 0, consecutive4xx: 0 })
			const afterReset = holder.get()
			replacement.resolve(oldClient)
			await replacement.promise
			expect(holder.get()).toBe(afterReset)
			fresh.resolve(newClient)
			expect(await afterReset).toBe(newClient)
		})

		it('shares one build between concurrent calls, including an age refresh', async () => {
			vi.useFakeTimers()
			const initial = Promise.withResolvers<Innertube>()
			const replacement = Promise.withResolvers<Innertube>()

			const create = spyOn(Innertube, 'create')
				.mockReturnValueOnce(initial.promise)
				.mockReturnValueOnce(replacement.promise)

			const holder = createClientHolder(localOptions)
			const first = holder.get()
			expect(holder.get()).toBe(first)
			expect(create).toHaveBeenCalledTimes(1)
			initial.resolve(oldClient)
			await first
			vi.advanceTimersByTime(maxAge + 1)
			expect(holder.get()).toBe(first)
			expect(holder.get()).toBe(first)
			expect(create).toHaveBeenCalledTimes(2)
			replacement.resolve(newClient)
			await replacement.promise
		})

		it('does not let a failed pre-reset initial build reset a newer client', async () => {
			const initial = Promise.withResolvers<Innertube>()
			spyOn(Innertube, 'create')
				.mockReturnValueOnce(initial.promise)
				.mockResolvedValueOnce(newClient)
			const holder = createClientHolder(localOptions)
			const first = holder.get().catch(() => null)
			holder.reset()
			await holder.get()
			initial.reject(new Error('old address'))
			await first
			expect(await holder.get()).toBe(newClient)
		})

		it('tracks 4xx responses per client and ignores retired clients', async () => {
			vi.useFakeTimers()
			spyOn(globalThis, 'fetch').mockImplementation(
				Object.assign(async () => new Response(null, { status: 403 }), {
					preconnect: fetch.preconnect,
				}),
			)

			const create = spyOn(Innertube, 'create')
				.mockResolvedValueOnce(oldClient)
				.mockResolvedValueOnce(newClient)

			const holder = createClientHolder(localOptions)
			await holder.get()
			const oldFetch = create.mock.calls[0]?.[0]?.fetch
			expect(oldFetch).toBeDefined()
			await oldFetch?.('https://www.youtube.com/')
			expect(holder.state().consecutive4xx).toBe(1)
			vi.advanceTimersByTime(maxAge + 1)
			await holder.get()
			expect(await holder.get()).toBe(newClient)
			const newFetch = create.mock.calls[1]?.[0]?.fetch
			expect(newFetch).toBeDefined()
			await oldFetch?.('https://www.youtube.com/')
			expect(holder.state().consecutive4xx).toBe(0)
			await newFetch?.('https://www.youtube.com/')
			expect(holder.state().consecutive4xx).toBe(1)
			await Promise.all(
				Array.from({ length: 4 }, async () => newFetch?.('https://www.youtube.com/')),
			)
			expect(holder.state().hasClient).toBe(false)
		})
	})
})

import { afterEach, describe, expect, it, mock, spyOn, vi } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { Innertube } from 'youtubei.js'

import { stubFetch } from '#tests/helpers/proxy-rotation'

import { createClientHolder } from './youtube'

const localOptions = {
	generate_session_locally: true,
	retrieve_player: false,
	retrieve_innertube_config: false,
}

const oldClient = await Innertube.create(localOptions)

const newClient = await Innertube.create(localOptions)

const maxAge = 6 * 60 * 60 * 1000

describe('createClientHolder', () => {
	afterEach(() => {
		mock.restore()
		vi.useRealTimers()
	})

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

	it('keeps the aged client when YouTube does not answer the session request of a refresh', async () => {
		vi.useFakeTimers()
		spyOn(invariant, 'warn').mockImplementation(() => {
			/* Keep the expected warning out of the test output. */
		})

		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
			stubFetch(async () => {
				throw new Error('offline')
			}),
		)

		const create = spyOn(Innertube, 'create')

		const holder = createClientHolder({
			retrieve_player: false,
			retrieve_innertube_config: false,
		})

		// The first client still falls back to a session of its own, as there is no older one to keep
		const first = await holder.get()
		vi.advanceTimersByTime(maxAge + 1)
		expect(await holder.get()).toBe(first)
		await Promise.allSettled(create.mock.results.map(async ({ value }) => value))

		expect(await holder.get()).toBe(first)
		expect(fetcher).toHaveBeenCalledTimes(2)
		vi.advanceTimersByTime(30_000)
		await holder.get()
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
		spyOn(Innertube, 'create').mockReturnValueOnce(initial.promise).mockResolvedValueOnce(newClient)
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
		await Promise.all(Array.from({ length: 4 }, async () => newFetch?.('https://www.youtube.com/')))
		expect(holder.state().hasClient).toBe(false)
	})
})

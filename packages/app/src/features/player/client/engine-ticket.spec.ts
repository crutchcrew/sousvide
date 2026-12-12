import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { ticketHeaders } from '#/lib/playback-ticket'
import { TICKET_HEADER } from '#/lib/ticket'

import { PlaybackDiagnostics } from './diagnostics'
import { pending, setupEngineTests, ticketFor } from './engine-test-harness'
import {
	checkBackgroundPolling,
	checkRateLimitedMint,
	jumpPastExpiry,
	NEW_TICKET,
	OLD_TICKET,
	PLAYBACK,
	REFUSED,
	RENEW,
	SESSION_EXPIRED,
	setOnline,
	settleFetch,
	setVisibility,
	START,
	ticketEngine,
	VIDEO_ID,
	WAKE,
	WATCH,
	watchResponse,
} from './engine-ticket-test-harness'

describe('player engine playback ticket', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
		setVisibility('visible')
		setOnline(true)
	})

	afterEach(() => {
		setSystemTime()
		Reflect.deleteProperty(document, 'visibilityState')
		Reflect.deleteProperty(navigator, 'onLine')
	})

	it('renews on wake after the timer slept through expiry', async () => {
		const { engine, requests, wake } = await ticketEngine()
		jumpPastExpiry()
		setVisibility('hidden')
		wake('visibilitychange')
		expect(requests).toEqual([])
		setVisibility('visible')
		wake('visibilitychange')
		await settleFetch()

		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
		expect(ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
	})

	it.each(['pageshow', 'resume', 'online', 'play'] as const)(
		'renews an expired ticket on %s',
		async (event) => {
			const { engine, requests, wake } = await ticketEngine()
			jumpPastExpiry()
			wake(event)
			await settleFetch()

			expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])
			expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
		},
	)

	it('does nothing on wake while the ticket is fresh', async () => {
		const { requests, wake } = await ticketEngine()
		wake('visibilitychange')
		wake('pageshow')
		wake('play')
		expect(requests).toEqual([])
	})

	it('shares one renewal among triggers that coincide', async () => {
		const { answers, engine, fail, requests, wake } = await ticketEngine()
		const response = Promise.withResolvers<Response>()
		answers.renew = async () => response.promise
		jumpPastExpiry()
		wake('visibilitychange')
		wake('pageshow')
		wake('play')
		fail()
		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])
		response.resolve(watchResponse({ ticket: NEW_TICKET }))
		await settleFetch()

		expect(requests).toHaveLength(1)
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
	})

	it('retries a 401 from the proxy with the renewed ticket', async () => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture the recovery action without scheduling uploads.
		})

		pending.push(() => {
			record.mockRestore()
		})

		const { engine, fail, onError, requests, retry } = await ticketEngine({ diagnostics: true })
		fail()
		expect(retry).not.toHaveBeenCalled()
		await settleFetch()
		vi.advanceTimersByTime(0)

		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
		expect(retry.mock.calls).toEqual([[0]])
		expect(onError).not.toHaveBeenCalled()
		expect(record).toHaveBeenCalledWith('recovery', { action: 'ticket-renew' })
	})

	it('waits for play to retry a 401 that came while paused', async () => {
		const { fail, onError, retry, setPaused, wake } = await ticketEngine()
		setPaused(true)
		fail()
		await settleFetch()
		vi.advanceTimersByTime(5000)
		expect(retry).not.toHaveBeenCalled()

		setPaused(false)
		wake('play')
		expect(retry.mock.calls).toEqual([[0]])
		expect(onError).not.toHaveBeenCalled()
	})

	it('falls back to the whole document when renewal is refused', async () => {
		const { answers, engine, fail, onError, requests, retry } = await ticketEngine()
		answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
		fail()
		await settleFetch()
		vi.advanceTimersByTime(0)

		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: WATCH, ticket: null },
		])
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
		expect(retry.mock.calls).toEqual([[0]])
		expect(onError).not.toHaveBeenCalled()
	})

	it('shows the session expired error when no ticket can be had', async () => {
		const { answers, fail, onError, onStatus, requests, retry, wake } = await ticketEngine()
		answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
		answers.mint = () => watchResponse({ ticket: null })
		fail()
		await settleFetch()

		expect(onError.mock.calls).toEqual([[SESSION_EXPIRED]])
		expect(onStatus).toHaveBeenLastCalledWith('error')
		jumpPastExpiry()
		wake('play')
		await settleFetch()
		expect(requests).toHaveLength(2)
		expect(retry).not.toHaveBeenCalled()
	})

	it('does not loop on a 401 that persists', async () => {
		const { fail, onError, requests, retry } = await ticketEngine()
		fail()
		await settleFetch()
		vi.advanceTimersByTime(0)
		expect(retry).toHaveBeenCalledTimes(1)

		fail()
		expect(onError.mock.calls).toEqual([['Playback failed (Shaka 1001)']])
		vi.advanceTimersByTime(1999)
		expect(retry).toHaveBeenCalledTimes(1)
		vi.advanceTimersByTime(1)
		expect(retry).toHaveBeenCalledTimes(2)
		expect(requests).toHaveLength(1)

		vi.advanceTimersByTime(58_000)
		fail()
		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: RENEW, ticket: NEW_TICKET },
		])
	})

	it('keeps a transient failure retryable', async () => {
		const { answers, engine, onError, requests, wake } = await ticketEngine()
		answers.renew = () => new Response('', { status: 503 })
		jumpPastExpiry()
		wake('pageshow')
		await settleFetch()
		vi.advanceTimersByTime(60_000)
		expect(requests).toHaveLength(1)
		expect(onError).not.toHaveBeenCalled()

		answers.renew = () => watchResponse({ ticket: NEW_TICKET })
		wake('play')
		await settleFetch()
		expect(requests).toHaveLength(2)
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
	})

	it('renews before a reload', async () => {
		const { engine, requests } = await ticketEngine()
		jumpPastExpiry()

		await engine.switchProtocol('dash')

		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: PLAYBACK, ticket: NEW_TICKET },
		])
	})

	it('shows the session expired error for a load refused with TICKET_REQUIRED', async () => {
		const { answers, engine, onError, onStatus, requests } = await ticketEngine()
		answers.playback = () => watchResponse({ playback: null, errors: { playback: REFUSED } })

		await engine.switchProtocol('dash')

		expect(requests).toEqual([{ url: PLAYBACK, ticket: OLD_TICKET }])
		expect(onError.mock.calls).toEqual([[SESSION_EXPIRED]])
		expect(onStatus).toHaveBeenLastCalledWith('error')
	})

	it('makes no ticket requests without a ticket', async () => {
		const { fail, onError, requests, wake } = await ticketEngine({ signedIn: true })
		jumpPastExpiry()
		wake('pageshow')
		wake('visibilitychange')
		wake('play')
		fail()
		await settleFetch()

		expect(requests).toEqual([])
		expect(onError.mock.calls).toEqual([['Playback failed (Shaka 1001)']])
	})

	it('ignores a renewal response from before a newer load', async () => {
		const { answers, engine, fail, onError, requests, retry } = await ticketEngine()
		const previous = Promise.withResolvers<Response>()
		const current = Promise.withResolvers<Response>()
		answers.renew = async () => previous.promise
		jumpPastExpiry()
		fail()
		const loading = engine.switchProtocol('dash')
		answers.renew = async () => current.promise
		await settleFetch()
		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])
		previous.resolve(watchResponse({ ticket: ticketFor(VIDEO_ID, WAKE + 800) }))
		await settleFetch()
		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: RENEW, ticket: OLD_TICKET },
		])
		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
		current.resolve(watchResponse({ ticket: NEW_TICKET }))
		await loading
		vi.advanceTimersByTime(0)

		expect(requests.at(-1)).toEqual({ url: PLAYBACK, ticket: NEW_TICKET })
		expect(retry).not.toHaveBeenCalled()
		expect(onError).not.toHaveBeenCalled()
	})

	it('does not keep a ticket minted after dispose', async () => {
		const { answers, engine, fail, onError, requests, retry, wake } = await ticketEngine()
		const response = Promise.withResolvers<Response>()
		answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
		answers.mint = async () => response.promise
		fail()
		await settleFetch()
		expect(requests).toHaveLength(2)
		await engine.dispose()
		response.resolve(watchResponse({ ticket: NEW_TICKET }))
		await settleFetch()
		wake('pageshow')
		vi.advanceTimersByTime(60_000)

		expect(engine.ticketHeaders()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
		expect(ticketHeaders()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
		expect(requests).toHaveLength(2)
		expect(retry).not.toHaveBeenCalled()
		expect(onError).not.toHaveBeenCalled()
	})

	it.each(['hidden', 'offline'] as const)(
		'does not poll on a transient failure while %s',
		checkBackgroundPolling,
	)

	it.each(['ticket', 'playback'] as const)(
		'can retry a mint rate-limited on its %s part',
		checkRateLimitedMint,
	)
})

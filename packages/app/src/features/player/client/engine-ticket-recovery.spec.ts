import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { SESSION_EXPIRED } from '@sousvide/player/errors'
import { settleFetch, setupEngineTests } from '@sousvide/player/testing/engine'

import { ticketHeaders } from '#/lib/playback-ticket'
import { TICKET_HEADER } from '#/lib/ticket'

import {
	hangUntilAbort,
	jumpPastExpiry,
	NEW_TICKET,
	OLD_TICKET,
	PLAYBACK,
	REFUSED,
	RENEW,
	setOnline,
	setVisibility,
	START,
	ticketEngine,
	WATCH,
	watchResponse,
} from './engine-ticket-test-harness'

describe('player engine ticket recovery', () => {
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

	it('reports an expired session if a scheduled streaming retry cannot get a ticket', async () => {
		const { answers, fail, onError, onStatus, requests, retry } = await ticketEngine()
		answers.renew = () => new Response('', { status: 503 })
		jumpPastExpiry()
		fail()
		await settleFetch()
		expect(onError).not.toHaveBeenCalled()

		answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
		answers.mint = () => watchResponse({ ticket: null, errors: { playback: REFUSED } })
		vi.advanceTimersByTime(2000)
		await settleFetch()

		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: WATCH, ticket: null },
		])
		expect(onError.mock.calls).toEqual([[SESSION_EXPIRED]])
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(retry).not.toHaveBeenCalled()
	})

	it.each([null, undefined])(
		'reloads without a ticket when the whole document returns %s after sign-in',
		async (ticket) => {
			const { answers, app, engine, fail, onError, onStatus, requests, retry } =
				await ticketEngine()

			answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
			answers.mint = () =>
				ticket === null ? watchResponse({ ticket, errors: {} }) : watchResponse()
			fail()
			await settleFetch()
			vi.advanceTimersByTime(0)

			await engine.switchProtocol('dash')

			expect(requests).toEqual([
				{ url: RENEW, ticket: OLD_TICKET },
				{ url: WATCH, ticket: null },
				{ url: PLAYBACK, ticket: null },
			])
			expect(app.headers()).toEqual({})
			expect(ticketHeaders()).toEqual({})
			expect(retry.mock.calls).toEqual([[0]])
			expect(onError).not.toHaveBeenCalled()
			expect(onStatus).toHaveBeenLastCalledWith('ready')
		},
	)

	it('can renew on play after the renewal fetch times out', async () => {
		const { answers, app, engine, onError, onStatus, requests, wake } = await ticketEngine()
		answers.renew = hangUntilAbort
		jumpPastExpiry()
		wake('pageshow')
		vi.advanceTimersByTime(14_999)
		wake('play')
		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])

		vi.advanceTimersByTime(1)
		await settleFetch()
		expect(app.headers()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
		answers.renew = () => watchResponse({ ticket: NEW_TICKET })
		wake('play')
		await settleFetch()
		expect(requests).toHaveLength(2)
		await engine.switchProtocol('dash')

		expect(requests.at(-1)).toEqual({ url: PLAYBACK, ticket: NEW_TICKET })
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		expect(onError).not.toHaveBeenCalled()
	})

	it("switches protocols without waiting for an earlier load's renewal", async () => {
		const { answers, engine, fail, onError, onStatus, requests } = await ticketEngine()
		answers.renew = hangUntilAbort
		fail()
		await settleFetch()
		expect(requests).toEqual([{ url: RENEW, ticket: OLD_TICKET }])

		await engine.switchProtocol('dash')

		expect(requests).toEqual([
			{ url: RENEW, ticket: OLD_TICKET },
			{ url: PLAYBACK, ticket: OLD_TICKET },
		])
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		expect(onError).not.toHaveBeenCalled()
	})

	it.each(['renewal fetch', 'mint response body'] as const)(
		'switches protocols after the pending %s times out',
		async (stalled) => {
			const { answers, engine, onError, onStatus, requests, wake } = await ticketEngine()
			answers.renew =
				stalled === 'renewal fetch'
					? hangUntilAbort
					: () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
			answers.mint = (signal) =>
				Object.assign(watchResponse(), { json: async () => hangUntilAbort(signal) })

			const initialRequests = [
				{ url: RENEW, ticket: OLD_TICKET },
				...(stalled === 'mint response body' ? [{ url: WATCH, ticket: null }] : []),
			]

			jumpPastExpiry()
			wake('pageshow')
			await settleFetch()
			const switching = engine.switchProtocol('dash')
			answers.renew = () => watchResponse({ ticket: NEW_TICKET })

			vi.advanceTimersByTime(14_999)
			await settleFetch()
			expect(requests).toEqual(initialRequests)

			vi.advanceTimersByTime(1)
			await settleFetch()
			expect(requests.slice(initialRequests.length)).toEqual([
				{ url: RENEW, ticket: OLD_TICKET },
				{ url: PLAYBACK, ticket: NEW_TICKET },
			])
			await switching
			expect(onStatus).toHaveBeenLastCalledWith('ready')
			expect(onError).not.toHaveBeenCalled()
		},
	)
})

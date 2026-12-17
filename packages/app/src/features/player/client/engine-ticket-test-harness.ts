import { expect, setSystemTime, spyOn, vi, type Mock } from 'bun:test'

import { ticketHeaders } from '#/lib/playback-ticket'
import { TICKET_HEADER } from '#/lib/ticket'
import { playbackFactory } from '#tests/factories/playback'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import type { WatchDocument } from '../api'
import { AppPlayerBackend } from './backend'
import { loadingEngine, pending, shaka } from './engine-test-harness'

/** The client reads the ticket fields without verifying the signature. */
export function ticketFor(videoId: string, expSeconds: number): string {
	return `${expSeconds - 900}.${expSeconds}.${videoId}.${'a'.repeat(43)}`
}

export const VIDEO_ID = 'abcdefghijk'

export const WATCH = '/api/watch/abcdefghijk'

export const RENEW = `${WATCH}?parts=ticket`

export const PLAYBACK = `${WATCH}?parts=playback&protocol=dash`

export const START = 1_800_000_000

export const WAKE = START + 45 * 60

export const OLD_TICKET = ticketFor(VIDEO_ID, START + 15 * 60)

export const NEW_TICKET = ticketFor(VIDEO_ID, WAKE + 15 * 60)

export const REFUSED = {
	code: 'TICKET_REQUIRED',
	message: 'A playback ticket is required',
} as const

type WakeEvent = 'pageshow' | 'online' | 'visibilitychange' | 'resume' | 'play'

export function watchResponse(overrides: Partial<WatchDocument> = {}): Response {
	return Response.json(watchDocumentFactory.build(overrides))
}

export async function settleFetch(): Promise<void> {
	// Let the response body and renewal settle while the playback timers stay frozen.
	const { port1, port2 } = new MessageChannel()

	await new Promise<void>((resolve) => {
		port1.addEventListener(
			'message',
			() => {
				port1.close()
				port2.close()
				resolve()
			},
			{ once: true },
		)
		port1.start()
		port2.postMessage(null)
	})
}

export function jumpPastExpiry(): void {
	// Move wall time without firing the timers that would have run before expiry.
	setSystemTime(WAKE * 1000)
}

export function setVisibility(value: DocumentVisibilityState): void {
	Object.defineProperty(document, 'visibilityState', { configurable: true, value })
}

export function setOnline(value: boolean): void {
	Object.defineProperty(navigator, 'onLine', { configurable: true, value })
}

type Answer = (signal: RequestInit['signal']) => Response | Promise<Response>

interface TicketEngine extends Awaited<ReturnType<typeof loadingEngine>> {
	/** The app's backend, which holds the ticket the engine keeps renewed. */
	app: AppPlayerBackend
	answers: Record<'renew' | 'mint' | 'playback', Answer>
	requests: { url: string; ticket: string | null }[]
	retry: Mock<InstanceType<typeof shaka.Player>['retryStreaming']>
	fail: () => void
	setPaused: (value: boolean) => void
	wake: (event: WakeEvent) => void
}

export async function ticketEngine({
	signedIn = false,
	diagnostics = false,
}: { signedIn?: boolean; diagnostics?: boolean } = {}): Promise<TicketEngine> {
	const playback = playbackFactory.build()

	const app = new AppPlayerBackend({ ticket: signedIn ? null : OLD_TICKET })
	const loaded = await loadingEngine(diagnostics, playback, { backend: app })
	const { player, video, fetchSpy } = loaded

	const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)

	const requests: { url: string; ticket: string | null }[] = []

	const answers: TicketEngine['answers'] = {
		renew: () => watchResponse({ ticket: NEW_TICKET }),
		mint: () => watchResponse({ ticket: NEW_TICKET }),
		playback: () => watchResponse({ playback }),
	}

	async function fetchWatch(
		input: Parameters<typeof fetch>[0],
		options?: Parameters<typeof fetch>[1],
	) {
		const url = input instanceof Request ? input.url : `${input}`
		requests.push({ url, ticket: new Headers(options?.headers).get(TICKET_HEADER) })

		if (url === RENEW) {
			return answers.renew(options?.signal)
		}

		return url === WATCH ? answers.mint(options?.signal) : answers.playback(options?.signal)
	}

	fetchSpy.mockImplementation(Object.assign(fetchWatch, { preconnect: fetch.preconnect }))

	pending.push(() => {
		retry.mockRestore()
	})

	function setPaused(value: boolean) {
		Object.defineProperty(video, 'paused', { configurable: true, value })
	}

	function fail() {
		const error = new shaka.util.Error(
			shaka.util.Error.Severity.CRITICAL,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.BAD_HTTP_STATUS,
			'/player/proxy/videoplayback?id=test',
			401,
		)

		// Shaka sends the error event before invoking the failure callback.
		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		player.getConfiguration().streaming.failureCallback(error)
	}

	function wake(event: WakeEvent) {
		const targets = {
			visibilitychange: document,
			resume: document,
			play: video,
			pageshow: globalThis,
			online: globalThis,
		}

		targets[event].dispatchEvent(new Event(event))
	}

	setPaused(false)

	return { ...loaded, app, answers, requests, retry, fail, setPaused, wake }
}

export async function checkBackgroundPolling(state: 'hidden' | 'offline'): Promise<void> {
	const { answers, app, requests, wake } = await ticketEngine()
	answers.renew = () => new Response('', { status: 503 })
	vi.advanceTimersByTime(13 * 60_000)
	await settleFetch()
	expect(requests).toHaveLength(1)

	if (state === 'hidden') {
		setVisibility('hidden')
	} else {
		setOnline(false)
	}

	vi.advanceTimersByTime(60_000)
	expect(requests).toHaveLength(1)
	setVisibility('visible')
	setOnline(true)
	answers.renew = () => watchResponse({ ticket: NEW_TICKET })
	wake(state === 'hidden' ? 'visibilitychange' : 'online')
	await settleFetch()

	expect(requests).toHaveLength(2)
	expect(app.headers()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
}

export async function checkRateLimitedMint(part: 'ticket' | 'playback'): Promise<void> {
	const { answers, app, onError, requests, wake } = await ticketEngine()
	answers.renew = () => watchResponse({ ticket: null, errors: { ticket: REFUSED } })
	answers.mint = () =>
		watchResponse({
			ticket: null,
			errors: { [part]: { code: 'RATE_LIMITED', message: 'Try again later' } },
		})
	jumpPastExpiry()
	wake('resume')
	await settleFetch()
	expect(requests).toHaveLength(2)

	answers.mint = () => watchResponse({ ticket: NEW_TICKET })
	wake('play')
	await settleFetch()
	expect(requests).toHaveLength(4)
	expect(app.headers()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
	expect(onError).not.toHaveBeenCalled()
}

export async function checkStaleRenewal(): Promise<void> {
	const { answers, app, engine, fail, onError, requests, retry } = await ticketEngine()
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
	expect(app.headers()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
	current.resolve(watchResponse({ ticket: NEW_TICKET }))
	await loading
	vi.advanceTimersByTime(0)

	expect(requests.at(-1)).toEqual({ url: PLAYBACK, ticket: NEW_TICKET })
	expect(retry).not.toHaveBeenCalled()
	expect(onError).not.toHaveBeenCalled()
}

export async function checkTransientRecovery(): Promise<void> {
	const { answers, app, fail, onError, requests, retry } = await ticketEngine()
	answers.renew = () => new Response('', { status: 503 })
	jumpPastExpiry()
	fail()
	await settleFetch()
	expect(onError).not.toHaveBeenCalled()

	answers.renew = () => watchResponse({ ticket: NEW_TICKET })
	vi.advanceTimersByTime(2000)
	await settleFetch()

	expect(requests).toEqual([
		{ url: RENEW, ticket: OLD_TICKET },
		{ url: RENEW, ticket: OLD_TICKET },
	])
	expect(app.headers()).toEqual({ [TICKET_HEADER]: NEW_TICKET })
	expect(retry.mock.calls).toEqual([[0]])
	expect(onError).not.toHaveBeenCalled()

	fail()
	await settleFetch()
	expect(requests).toHaveLength(2)
	expect(onError.mock.calls).toEqual([['Playback failed (Shaka 1001)']])
}

export async function hangUntilAbort(signal: RequestInit['signal']): Promise<never> {
	if (!signal) {
		throw new Error('Expected the ticket request to be abortable')
	}

	signal.throwIfAborted()

	return new Promise((_resolve, reject) => {
		signal.addEventListener(
			'abort',
			() => {
				reject(new DOMException('The request was aborted', 'AbortError'))
			},
			{ once: true },
		)
	})
}

export async function checkMintAfterDispose(): Promise<void> {
	const { answers, app, engine, fail, onError, requests, retry, wake } = await ticketEngine()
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

	expect(app.headers()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
	expect(ticketHeaders()).toEqual({ [TICKET_HEADER]: OLD_TICKET })
	expect(requests).toHaveLength(2)
	expect(retry).not.toHaveBeenCalled()
	expect(onError).not.toHaveBeenCalled()
}

import { invariant } from '@crutchcrew/invariant'

import { config } from './config'
import { counter } from './metrics'
import { maybeWatching, notePlayback } from './playback-activity'

const ROTATION_TIMEOUT_MS = 45_000

/** A new address needs a moment to settle; a bot check right after a rotation is not new information. */
const COOLDOWN_MS = 60_000

const WINDOW_MS = 30 * 60_000

const MAX_PER_WINDOW = 3

/**
 * A refused search does not mean videos are refused. So searches get one per window, which leaves two
 * for the bot check, and none while someone may be watching: a rotation cuts off videos that still play.
 */
const MAX_FOR_SEARCH_PER_WINDOW = 1

const rotations = counter('youtube_proxy_rotations_total', 'YouTube proxy rotations by result')

const listeners = new Set<() => void>()

/**
 * Whatever belongs to the address YouTube saw registers here and starts over when a rotation gets a
 * new one: the InnerTube clients, cached stream URLs, the PO token minter.
 */
export function onProxyRotation(listener: () => void): void {
	listeners.add(listener)
}

function notifyRotation(): void {
	for (const listener of listeners) {
		listener()
	}
}

let started = 0

let active = 0

/** Rotations in flight: more than one only in specs, which create their own. */
const flights = new Set<Promise<boolean>>()

/** Resolves once no rotation is in flight, or as soon as `signal` aborts. */
export async function rotationSettled(signal?: AbortSignal | null): Promise<void> {
	if (flights.size === 0 || signal?.aborted === true) {
		return
	}

	const { promise: aborted, resolve } = Promise.withResolvers<null>()

	function stop(): void {
		resolve(null)
	}

	signal?.addEventListener('abort', stop, { once: true })

	try {
		await Promise.race([Promise.all(flights), aborted])
	} finally {
		signal?.removeEventListener('abort', stop)
	}
}

/**
 * Called before stream URLs are handed out, cached ones included: playback may start any moment, so a
 * search must not rotate the address now, and those of an address on its way out must not be used.
 */
export async function beginPlayback(): Promise<void> {
	notePlayback()
	await rotationSettled()
}

/** A point in time to hand to `overlapsRotation` later. */
export function rotationMark(): number {
	return active > 0 ? -1 : started
}

/**
 * Whether a rotation was in flight at any moment since `mark` was taken. The proxy drops every
 * tunnel while it changes address, so a request that failed then says nothing about YouTube.
 */
export function overlapsRotation(mark: number): boolean {
	return active > 0 || mark !== started
}

function record(result: 'ok' | 'failed' | 'skipped', reason: string, log = true): void {
	rotations.inc(1, { result })

	if (log) {
		invariant.log(`[youtube-proxy] rotation result=${result} reason=${JSON.stringify(reason)}`)
	}
}

interface RotationRequest {
	forSearch?: boolean
}

interface RotationOptions {
	url?: string
	now?: () => number
	reset?: () => void
	watching?: (now: number) => boolean
}

/**
 * Asks the proxy for a new address. Resolves true once it has one, false when there is no rotation
 * URL, the request was skipped (the limits, or a search while someone may be watching) or the proxy did
 * not answer 2xx. The clock, the reset and the playback check are injectable so the limits can be tested
 * without waiting half an hour.
 */
export function createProxyRotation({
	url,
	now = Date.now,
	reset = notifyRotation,
	watching = maybeWatching,
}: RotationOptions): (reason: string, request?: RotationRequest) => Promise<boolean> {
	let flight: Promise<boolean> | undefined
	let lastFinished = -Infinity
	let attempts: { at: number; forSearch: boolean }[] = []
	let skipLogged: 'limits' | 'watching' | undefined

	async function rotate(endpoint: string, reason: string): Promise<boolean> {
		started += 1
		active += 1

		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				signal: AbortSignal.timeout(ROTATION_TIMEOUT_MS),
				redirect: 'error',
			})

			// The status is the answer: a body that breaks off does not undo the new address.
			await response.body?.cancel().catch(() => null)

			if (!response.ok) {
				record('failed', reason)

				return false
			}

			// The new address owns no visitor identity or stream URL yet: start everything over.
			reset()
			record('ok', reason)

			return true
		} catch {
			record('failed', reason)

			return false
		} finally {
			active -= 1
			lastFinished = now()
			flight = undefined
		}
	}

	// oxlint-disable-next-line typescript/promise-function-async -- Returns the shared flight itself.
	return (reason, { forSearch = false } = {}) => {
		if (url === undefined) {
			return Promise.resolve(false)
		}

		if (flight !== undefined) {
			return flight
		}

		const time = now()
		attempts = attempts.filter(({ at }) => time - at < WINDOW_MS)

		const searchSpent =
			forSearch &&
			attempts.filter((earlier) => earlier.forSearch).length >= MAX_FOR_SEARCH_PER_WINDOW

		if (time - lastFinished < COOLDOWN_MS || attempts.length >= MAX_PER_WINDOW || searchSpent) {
			// Every request that meets the bot check lands here while the limits hold: count them all,
			// log the first.
			record('skipped', reason, skipLogged !== 'limits')
			skipLogged = 'limits'

			return Promise.resolve(false)
		}

		// Nothing is awaited between this and the start of the rotation. Playback that begins after it
		// waits for the new address.
		if (forSearch && watching(time)) {
			record('skipped', `someone may be watching, ${reason}`, skipLogged !== 'watching')
			skipLogged = 'watching'

			return Promise.resolve(false)
		}

		attempts.push({ at: time, forSearch })
		skipLogged = undefined

		const current = rotate(url, reason).finally(() => {
			flights.delete(current)
		})

		flights.add(current)
		flight = current

		return current
	}
}

export const requestProxyRotation = createProxyRotation({ url: config.youtubeProxyRotateUrl })

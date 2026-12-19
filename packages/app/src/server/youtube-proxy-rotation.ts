import { invariant } from '@crutchcrew/invariant'

import { config } from './config'
import { counter } from './metrics'

const ROTATION_TIMEOUT_MS = 45_000

/** A new address needs a moment to settle; a bot check right after a rotation is not new information. */
const COOLDOWN_MS = 60_000

const WINDOW_MS = 30 * 60_000

const MAX_PER_WINDOW = 3

const rotations = counter('youtube_proxy_rotations_total', 'YouTube proxy rotations by result')

const clientResets = new Set<() => void>()

/** Every InnerTube client holder registers its own reset, so a rotation starts them all afresh. */
export function registerYoutubeClientReset(reset: () => void): void {
	clientResets.add(reset)
}

function resetYoutubeClients(): void {
	for (const reset of clientResets) {
		reset()
	}
}

function record(result: 'ok' | 'failed' | 'skipped', reason: string): void {
	rotations.inc(1, { result })
	invariant.log(`[youtube-proxy] rotation result=${result} reason=${JSON.stringify(reason)}`)
}

interface RotationOptions {
	url?: string
	now?: () => number
	reset?: () => void
}

/**
 * Asks the proxy sidecar for a new address. Resolves true once it has one, false when there is no
 * hook, the limits skipped the request or the sidecar failed. The clock and the reset are injectable
 * so the limits can be tested without waiting half an hour.
 */
export function createProxyRotation({
	url,
	now = Date.now,
	reset = resetYoutubeClients,
}: RotationOptions): (reason: string) => Promise<boolean> {
	let flight: Promise<boolean> | undefined
	let lastFinished = -Infinity
	let attempts: number[] = []

	async function rotate(endpoint: string, reason: string): Promise<boolean> {
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				signal: AbortSignal.timeout(ROTATION_TIMEOUT_MS),
				redirect: 'error',
			})

			await response.body?.cancel()

			if (!response.ok) {
				record('failed', reason)

				return false
			}

			// The new address owns no visitor identity or stream URL yet: start every client over.
			reset()
			record('ok', reason)

			return true
		} catch {
			record('failed', reason)

			return false
		} finally {
			lastFinished = now()
			flight = undefined
		}
	}

	// oxlint-disable-next-line typescript/promise-function-async -- Returns the shared flight itself.
	return (reason) => {
		if (url === undefined) {
			return Promise.resolve(false)
		}

		if (flight !== undefined) {
			return flight
		}

		const time = now()
		attempts = attempts.filter((at) => time - at < WINDOW_MS)

		if (time - lastFinished < COOLDOWN_MS || attempts.length >= MAX_PER_WINDOW) {
			record('skipped', reason)

			return Promise.resolve(false)
		}

		attempts.push(time)
		flight = rotate(url, reason)

		return flight
	}
}

export const requestProxyRotation = createProxyRotation({ url: config.youtubeProxyRotateUrl })

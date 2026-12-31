import { env } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { Platform, type ApiResponse, type Innertube } from 'youtubei.js'

import { isDraining } from '#/server/lifecycle'
import { guard } from '#/server/upstream'
import { createClientHolder, withTimeout, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

import { evaluatePlayerScript } from './player-script'

// Deciphering stream URLs needs a JavaScript evaluator, which youtubei.js leaves to the platform
// (its Node build ships a stub that throws).
Platform.shim.eval = evaluatePlayerScript

const holder = createClientHolder({
	lang: 'en',
	location: 'US',
	timezone: 'UTC',
	// Loads the player script, which the n/sig deciphering of stream URLs needs.
	retrieve_player: true,
	// Not `generate_session_locally`: see `youtube()`.
})

/**
 * Playback client: like `youtube()` (same 6 h rotation and 4xx tracking) but with the player script
 * loaded, so `session.player.decipher` works.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function playbackInnertube(): Promise<Innertube> {
	return holder.get()
}

/** Loads the player script while the watch page is being prepared. */
export function warmUpPlaybackClient(): void {
	if (env.NODE_ENV === 'test' || isDraining()) {
		return
	}

	playbackInnertube().catch((error) => {
		invariant.warn('[playback] client warm-up failed:', error)
	})
}

export async function fetchPlayer(
	innertube: Innertube,
	videoId: string,
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
	extra: Record<string, unknown> = {},
): Promise<ApiResponse> {
	// No retry: playback is latency-sensitive and SABR reloads aren't idempotent; failures fall back to the next client.
	// Optional live VP9 must not open the circuit used by the main playback clients.
	const circuit = extra.client === 'IOS' ? 'innertube-player-ios' : 'innertube-player'

	// oxlint-disable-next-line typescript/promise-function-async
	return guard(circuit, () =>
		withTimeout(
			innertube.actions.execute('/player', {
				videoId,
				contentCheckOk: true,
				racyCheckOk: true,
				parse: false,
				...extra,
			}),
			YOUTUBE_DEFAULT_TIMEOUT_MS,
		),
	)
}

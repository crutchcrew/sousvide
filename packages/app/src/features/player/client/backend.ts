import type {
	AccessRenewal,
	PlaybackRequest,
	PlayerAccess,
	PlayerBackend,
	RenewalRequest,
	RequestKind,
} from '@sousvide/player/backend'
import { LOAD_FAILED, PlayerError, playerInvariant, SESSION_EXPIRED } from '@sousvide/player/errors'
import type { Playback, Protocol } from '@sousvide/player/playback'

import { holdTicket, ticketHeaders } from '#/lib/playback-ticket'
import type { SponsorBlockSegment } from '#/lib/sponsorblock'
import { TICKET_HEADER, ticketExpiry, ticketVideoId } from '#/lib/ticket'

import type { WatchPartError } from '../api'
import { fetchWatchParts, fetchWatchTicket, segmentsOf, WatchPartsError } from './watch-parts'

const PROXY_PATH = '/player/proxy'

/** The media routes: proxied googlevideo segments and the IOS VP9 segments of a live stream. */
const MEDIA_REQUEST_PATH = /^\/player\/(?:proxy\/videoplayback|[^/]+\/live)(?:\/|$)/u

/** The proxied live manifest. */
const MANIFEST_REQUEST_PREFIX = '/player/proxy/api/manifest/'

const TICKET_REQUEST_TIMEOUT_MS = 15_000

/** The playback ticket as the engine sees it: the video and expiry it names. */
interface TicketAccess extends PlayerAccess {
	readonly ticket: string
}

function ticketAccess(ticket: string | null): TicketAccess | null {
	return ticket === null
		? null
		: { ticket, videoId: ticketVideoId(ticket), expiresAt: ticketExpiry(ticket) * 1000 }
}

/** What to show for a `playback` part that came back null. `UNPLAYABLE` and `UPCOMING` carry YouTube's wording. */
function playbackFailure(error: WatchPartError | undefined): string {
	if (error?.code === 'TICKET_REQUIRED') {
		return SESSION_EXPIRED
	}

	if (error?.code === 'UNPLAYABLE' || error?.code === 'UPCOMING') {
		return error.message === '' ? 'Unplayable video' : error.message
	}

	return error?.code === 'BLOCKED' ? error.message : LOAD_FAILED
}

/** A refusal a retry would only repeat: any 4xx but a rate limit. */
function isRefusal(error: unknown): error is WatchPartsError {
	return (
		error instanceof WatchPartsError &&
		error.status >= 400 &&
		error.status < 500 &&
		error.status !== 429
	)
}

async function withTicketRequestDeadline<T>(
	disposeSignal: AbortSignal,
	request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const deadline = new AbortController()
	const signal = AbortSignal.any([disposeSignal, deadline.signal])

	const timer = setTimeout(() => {
		deadline.abort()
	}, TICKET_REQUEST_TIMEOUT_MS)

	try {
		return await request(signal)
	} finally {
		clearTimeout(timer)
	}
}

/*
 * The URL-safe base64 Shaka's `Uint8ArrayUtils.toBase64` writes, which the SABR route reads, without
 * loading Shaka into the page before the engine.
 */
function toBase64Url(bytes: Uint8Array): string {
	let binary = ''

	for (const byte of bytes) {
		binary += String.fromCodePoint(byte)
	}

	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_')
}

/** What the backend needs for one video. */
export interface AppPlayerBackendOptions {
	/** Public mode, anonymous: the signed ticket `/player/*` requires. */
	ticket: string | null
	/**
	 * The video's SponsorBlock segments, asked for in the same request as its first playback when
	 * set. `late`: the lookup missed the server's time budget; ask again.
	 */
	onSegments?: (segments: SponsorBlockSegment[], late: boolean) => void
}

/**
 * The engine's backend in the app: the watch document (`/api/watch/<id>`) for playback and the
 * ticket, the `/player/*` routes for the rest, and the ticket header on every request.
 */
export class AppPlayerBackend implements PlayerBackend {
	#access: TicketAccess | null = null
	#onSegments: AppPlayerBackendOptions['onSegments']

	public constructor(options: AppPlayerBackendOptions) {
		this.follow(options)
	}

	/** Takes what the next video needs, before the player loads it. */
	public follow({ ticket, onSegments }: AppPlayerBackendOptions): void {
		this.#access = ticketAccess(ticket)
		this.#onSegments = onSegments
		holdTicket(ticket)
	}

	/** `GET /api/watch/<id>?parts=playback`, with the SponsorBlock segments on a first load. */
	public async playback(
		videoId: string,
		protocol: Protocol | undefined,
		{ reload, signal }: PlaybackRequest,
	): Promise<Playback> {
		const onSegments = reload ? undefined : this.#onSegments
		const parts = onSegments ? (['playback', 'segments'] as const) : (['playback'] as const)

		try {
			const document = await fetchWatchParts(videoId, parts, {
				protocol,
				headers: this.headers(),
				signal,
			})

			const { playback } = document
			playerInvariant(playback, () => playbackFailure(document.errors.playback))

			if (onSegments && !signal.aborted) {
				const { segments, late } = segmentsOf(document)
				onSegments(segments, late)
			}

			return playback
		} catch (error) {
			playerInvariant(
				!(error instanceof WatchPartsError && error.status === 400),
				'Invalid video ID',
			)

			// Only a rate limit or a server error is worth asking again for.
			if (error instanceof WatchPartsError && error.status !== 429 && error.status < 500) {
				throw new PlayerError(LOAD_FAILED, { cause: error })
			}

			throw error
		}
	}

	public access(): PlayerAccess | null {
		return this.#access
	}

	/**
	 * `GET /api/watch/<id>?parts=ticket` with the current ticket. A refused one falls back to the
	 * whole watch document, the only one that mints a ticket without one.
	 */
	public async renewAccess({ signal, wanted }: RenewalRequest): Promise<AccessRenewal> {
		const access = this.#access

		if (access === null) {
			return { retry: false }
		}

		const { ticket, videoId } = access

		try {
			const document = await withTicketRequestDeadline(signal, async (deadline) =>
				fetchWatchParts(videoId, ['ticket'], {
					headers: { [TICKET_HEADER]: ticket },
					signal: deadline,
				}),
			)

			const failure = document.errors.ticket

			if (failure?.code !== 'TICKET_REQUIRED' || !wanted()) {
				// A viewer who signed in since the page loaded can now play without a ticket.
				return document.ticket !== undefined && failure === undefined
					? this.#renewal(ticket, document.ticket)
					: { retry: true }
			}

			const result = await withTicketRequestDeadline(signal, async (deadline) =>
				fetchWatchTicket(videoId, deadline),
			)

			return 'ticket' in result ? this.#renewal(ticket, result.ticket) : { retry: result.limited }
		} catch (error) {
			return { retry: !isRefusal(error) }
		}
	}

	#renewal(previous: string, ticket: string | null): AccessRenewal {
		return {
			hold: () => {
				this.#access = ticketAccess(ticket)

				// The page may already hold a ticket from a replacement player.
				if (ticketHeaders()[TICKET_HEADER] === previous) {
					holdTicket(ticket)
				}
			},
		}
	}

	public headers(): Record<string, string> {
		return this.#access === null ? {} : { [TICKET_HEADER]: this.#access.ticket }
	}

	/** `POST /player/<id>/sabr` with `{ reloadPlaybackContext }` (base64). */
	public async reloadSabr(
		videoId: string,
		context: Uint8Array,
		signal: AbortSignal,
	): Promise<Response> {
		return fetch(`/player/${encodeURIComponent(videoId)}/sabr`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...this.headers() },
			body: JSON.stringify({ reloadPlaybackContext: toBase64Url(context) }),
			signal,
		})
	}

	/** `POST /player/<id>/po-token`: 204 once the server can mint again. */
	public async canMintPoToken(videoId: string, signal: AbortSignal): Promise<boolean> {
		const response = await fetch(`/player/${encodeURIComponent(videoId)}/po-token`, {
			method: 'POST',
			headers: this.headers(),
			signal,
		})

		return response.status === 204
	}

	/** Routes requests to Google through our own `/player/proxy`: `https://<host>/<path>?<query>` becomes
	 *  `/player/proxy/<path>?<query>&__host=<host>`, so the browser only ever talks to sousvide. */
	// oxlint-disable-next-line typescript/class-methods-use-this -- Part of the backend the engine is given.
	public requestUrl(url: URL): URL {
		if (url.origin === location.origin) {
			return url
		}

		const proxied = new URL(`${PROXY_PATH}${url.pathname}`, location.origin)
		url.searchParams.forEach((value, key) => {
			proxied.searchParams.append(key, value)
		})
		proxied.searchParams.set('__host', url.host)

		return proxied
	}

	/** `/player/<id>/live/<itag>/`, on our own origin: the MPD it goes into is Google's. */
	// oxlint-disable-next-line typescript/class-methods-use-this -- Part of the backend the engine is given.
	public liveSegmentUrl(videoId: string, itag: number): string {
		return new URL(`/player/${videoId}/live/${itag}/`, location.origin).href
	}

	// oxlint-disable-next-line typescript/class-methods-use-this -- Part of the backend the engine is given.
	public requestKind(url: URL): RequestKind | null {
		const path = url.pathname

		if (url.origin !== location.origin || !path.startsWith('/player/')) {
			return null
		}

		if (MEDIA_REQUEST_PATH.test(path)) {
			return 'media'
		}

		return path.startsWith(MANIFEST_REQUEST_PREFIX) ? 'manifest' : 'server'
	}

	/** `GET /healthz`. */
	// oxlint-disable-next-line typescript/class-methods-use-this -- Part of the backend the engine is given.
	public async reachable(signal: AbortSignal): Promise<boolean> {
		const response = await fetch('/healthz', { cache: 'no-store', signal })

		return response.ok
	}
}

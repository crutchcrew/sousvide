import type { Playback, Protocol } from './playback'

/**
 * Access the server grants the player's requests for a while (the app's playback ticket). The
 * engine keeps it renewed: before it runs out, after a request is refused with 401, and when the
 * page wakes.
 */
export interface PlayerAccess {
	/** The video it was granted for. */
	readonly videoId: string
	/** When it runs out, in milliseconds since the epoch. */
	readonly expiresAt: number
}

/**
 * The answer to a renewal. `hold` makes the new access the one requests carry; the engine skips it
 * when the answer comes too late. `retry`: the renewal failed in a way worth trying again, rather
 * than being refused for good.
 */
export type AccessRenewal = { readonly hold: () => void } | { readonly retry: boolean }

/**
 * What a request the engine sent is for, read from its URL: a media segment, a live manifest
 * refresh, or anything else on the server.
 */
export type RequestKind = 'media' | 'manifest' | 'server'

export interface PlaybackRequest {
	/** A switch or a recovery of the video that is playing, not its first load. */
	reload: boolean
	/** Aborted once the load that asked is replaced or the engine is disposed. */
	signal: AbortSignal
}

export interface RenewalRequest {
	/** Aborted when the engine is disposed. */
	signal: AbortSignal
	/** Whether the engine still wants the renewal, checked before any further request. */
	wanted: () => boolean
}

/** Everything the engine asks the server: the engine knows no routes, headers or documents. */
export interface PlayerBackend {
	/**
	 * The playback of `videoId` over `protocol`, or over the best one for the video when undefined.
	 * Rejects with a `PlayerError` whose message is for the viewer when trying again can't help, and
	 * with any other error when it can.
	 */
	playback: (
		videoId: string,
		protocol: Protocol | undefined,
		request: PlaybackRequest,
	) => Promise<Playback>
	/**
	 * The access requests carry now, or null when the server needs none. The same object until the
	 * access changes: the engine compares them to tell a renewal that came too late.
	 */
	access: () => PlayerAccess | null
	/** Asks for a renewal of the access. */
	renewAccess: (request: RenewalRequest) => Promise<AccessRenewal>
	/** The headers every request to the server carries: the access, or none. */
	headers: () => Record<string, string>
	/**
	 * Sends the SABR session's reload context and answers the server's response, which holds a
	 * `SabrReload` when it's ok. A 401 is the access running out.
	 */
	reloadSabr: (videoId: string, context: Uint8Array, signal: AbortSignal) => Promise<Response>
	/** Whether the server can mint a PO token for `videoId` now, after it couldn't for its playback. */
	canMintPoToken: (videoId: string, signal: AbortSignal) => Promise<boolean>
	/** The URL to request `url` at: a stream URL is bound to the server's IP, so it goes through the server. */
	requestUrl: (url: URL) => URL
	/** The URL of a live VP9 level's segments, which the engine follows with the segment number. */
	liveSegmentUrl: (videoId: string, itag: number) => string
	/** What the request sent to `url` is for, or null for one that didn't go to the server. */
	requestKind: (url: URL) => RequestKind | null
	/** Whether the server answers, once requests have failed for a while. */
	reachable: (signal: AbortSignal) => Promise<boolean>
}

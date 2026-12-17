import type { SabrFormat } from 'googlevideo/shared-types'

/** How the media reaches the player. Live is never SABR. */
export type Protocol = 'dash' | 'sabr' | 'hls'

/** IOS VP9 video levels added above the live DASH manifest's H.264 ladder. */
export interface LiveVp9Format {
	itag: number
	width: number
	height: number
	fps: number
	bandwidth: number
	codecs: string
}

/** The `playback` part of the watch document: everything a player needs to start playback. */
export interface Playback {
	videoId: string
	/** Which path resolved it; the engine configures Shaka per mode. */
	mode: 'direct' | 'sabr' | 'live' | 'post-live'
	/** The protocol in use, and every one this video can be played over (the viewer may switch). */
	protocol: Protocol
	sources: Protocol[]
	/** Direct/SABR: an MPD built by `toDash` on the server. Live/post-live: the upstream manifest URL,
	 *  refreshed by Shaka. Media URLs are left as-is; the engine routes them through /player/proxy. */
	manifest: { kind: 'mpd'; mpd: string } | { kind: 'url'; url: string; format: 'dash' | 'hls' }
	/** From the formats: the trimmed player response has no length. Null for live. */
	durationSecs: number | null
	/**
	 * Live and post-live DASH: the segment length, and for a live stream how far back the timeline
	 * is extended (live-dvr.ts, client side). Null when the stream has only HLS.
	 */
	live: {
		segmentSecs: number
		dvrWindowSecs: number | null
		/** Extra live DASH video levels; empty for post-live or when IOS has none. */
		vp9: LiveVp9Format[]
	} | null
	/** Widevine: `/player/<id>/license?drm=<drmParams>`. */
	drm: { licenseUrl: string } | null
	/** The proxied HLS master the AirPlay receiver fetches (`/player/<id>/airplay/…`); null when VISIONOS has no HLS (SABR, DRM). */
	airplay: { url: string } | null
	sabr: SabrSession | null
	/** Bound to the video; SABR must keep this token for the whole session. Cold-start if minting failed. */
	poToken: string | null
	/** Whether this session started with a minted token; false for cold-start tokens and tokenless paths. */
	poTokenMinted: boolean
	/**
	 * The signed progressive MP4 (itag 18), the last resort of a client whose engine can't play
	 * `protocol`. Null when YouTube lists none. It needs `Range` requests, and YouTube refuses it for
	 * some videos: see the API reference.
	 */
	progressive: { url: string; mimeType: string; width: number; height: number } | null
}

/** What the server resolves; the watch document adds `progressive` from the video document. */
export type ResolvedPlayback = Omit<Playback, 'progressive'>

export interface SabrSession {
	streamingUrl: string
	/** Base64 `video_playback_ustreamer_config`. */
	ustreamerConfig: string
	formats: SabrFormat[]
	clientInfo: { osName: string; osVersion: string; clientName: number; clientVersion: string }
}

/** `POST /player/<id>/sabr` with `{ reloadPlaybackContext: string }` (base64). */
export type SabrReload = Pick<SabrSession, 'streamingUrl' | 'ustreamerConfig'>

/** Error body for 4xx/5xx: `unplayable` carries YouTube's reason (404 private/removed, 451 region). */
export interface PlaybackError {
	error: 'invalid' | 'unauthenticated' | 'rate-limited' | 'unplayable' | 'blocked' | 'upstream'
	reason?: string
}

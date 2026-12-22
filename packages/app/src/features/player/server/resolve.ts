// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { playerInvariant } from '@sousvide/player/errors'
import type { LiveVp9Format, Protocol, ResolvedPlayback } from '@sousvide/player/playback'
import { createColdStartToken } from 'bgutils-js/webpo'
import type { ReloadPlaybackContext } from 'googlevideo/protos'
import { Constants, YT, type ApiResponse, type Innertube } from 'youtubei.js'

import { isBotCheckReason, withTimeout, YoutubeBlockedError } from '#/server/youtube'
import { onOneAddress, retryOnNewAddress } from '#/server/youtube-proxy-retry'
import { rotationMark } from '#/server/youtube-proxy-rotation'

import { buildSabrFormat } from 'googlevideo/utils'

import { buildDirectMpd } from './direct-mpd'
import { fetchPlayer, playbackInnertube } from './innertube'
import { seedPool, vp9Formats } from './live-vp9'
import { mintPoToken } from './po-token'

/**
 * Resolves how to play a video, on the server: what the in-browser player used to do with youtubei.js
 * (`#loadDirect`, `#loadManifest`, `#initSabr`), so the browser only receives one JSON document.
 */

/**
 * Client for direct live/DVR manifests, explicit DASH/HLS and SABR failure fallback. Since 2026-12-19,
 * its VOD URLs get googlevideo 403 past about 60 s of media without a PO token, so SABR is the default.
 */
const DIRECT_CLIENT = 'VISIONOS'

/** Thrown when YouTube says the video can't be played (private, removed, region locked, ...). */
export class UnplayableError extends Error {
	public readonly reason: string
	public readonly status: 404 | 451

	public constructor(reason: string, status: 404 | 451 = 404) {
		super(reason)
		this.name = 'UnplayableError'
		this.reason = reason
		this.status = status
	}
}

type StreamFormat = NonNullable<NonNullable<PlayerData['streamingData']>['adaptiveFormats']>[number]

/** Segment length assumed when a live manifest doesn't say. */
const DEFAULT_SEGMENT_SECS = 2

/** The longest live DVR window offered: 12 h. */
const MAX_DVR_SECS = 43_200

/** Optional IOS enrichment may only delay playback until this deadline from resolution start. */
const LIVE_VP9_WAIT_MS = 2500

export interface PlayerData {
	playabilityStatus?: { status?: string; reason?: string }
	streamingData?: {
		drmParams?: string
		adaptiveFormats?: {
			itag?: number
			mimeType?: string
			width?: number
			height?: number
			fps?: number
			bitrate?: number
			url?: string
			approxDurationMs?: string
			maxDvrDurationSec?: number
			targetDurationSec?: number
		}[]
		dashManifestUrl?: string
		hlsManifestUrl?: string
	}
	videoDetails?: {
		isLive?: boolean
		isLiveContent?: boolean
		isPostLiveDvr?: boolean
		isLiveDvrEnabled?: boolean
	}
}

/**
 * Resolves `videoId` over the requested protocol, or the best one when none is requested or the
 * requested one isn't available for this video. VOD defaults to SABR because direct VISIONOS URLs
 * get googlevideo 403 past about 60 s without a PO token (seen 2026-12-19). Direct remains for live/DVR,
 * explicit DASH/HLS and SABR failure fallback. `Playback.protocol` says which one was used and
 * `Playback.sources` which ones the viewer can switch between.
 */
export async function resolvePlayback(
	videoId: string,
	requested?: Protocol,
): Promise<ResolvedPlayback> {
	return retryOnNewAddress('playback', async () =>
		onOneAddress(async () => resolvePlaybackOnce(videoId, requested)),
	)
}

async function resolvePlaybackOnce(
	videoId: string,
	requested?: Protocol,
): Promise<ResolvedPlayback> {
	const start = performance.now()
	const iosDeadline = start + LIVE_VP9_WAIT_MS
	const innertube = await playbackInnertube()

	const playback =
		requested === undefined || requested === 'sabr'
			? await resolveChosenSabr(innertube, videoId, iosDeadline)
			: ((await resolveDirect(innertube, videoId, { requested, iosDeadline })) ??
				(await resolveSabr(innertube, videoId, requested)))

	invariant.log(`[player] ${videoId} ${playback.mode} ${Math.round(performance.now() - start)}ms`)

	return playback
}

/** How long a ready SABR playback waits for the direct client's answer about other sources. */
const DIRECT_SOURCES_WAIT_MS = 1500

/**
 * Default or explicit SABR playback. The direct client is asked in parallel to learn which other
 * protocols this video offers and to serve live/DVR or SABR failures, since its VOD URLs get
 * googlevideo 403 past about 60 s without a PO token (seen 2026-12-19). The cost is another InnerTube
 * request per SABR load. Once SABR is ready the direct answer gets `DIRECT_SOURCES_WAIT_MS`; a miss reports
 * SABR alone (unknown, so not claimed). If SABR fails, a playable direct result is awaited and used.
 */
async function resolveChosenSabr(
	innertube: Innertube,
	videoId: string,
	iosDeadline: number,
): Promise<ResolvedPlayback> {
	const direct = resolveDirect(innertube, videoId, { iosDeadline }).catch(() => null)
	let sabr: ResolvedPlayback

	try {
		sabr = await resolveSabr(innertube, videoId, 'sabr')
	} catch (error) {
		const fallback = await direct

		if (fallback) {
			return fallback
		}

		throw error
	}

	// oxlint-disable-next-line eslint/no-promise-executor-return, typescript/strict-void-return
	const timeout = new Promise<null>((resolve) => setTimeout(resolve, DIRECT_SOURCES_WAIT_MS, null))
	// Only real SABR playback is worth not waiting for; live and post-live DVR need the direct answer.
	const known = sabr.mode === 'sabr' ? await Promise.race([direct, timeout]) : await direct

	// A live HLS result plays in few browsers (see `liveFromManifests`), so it only wins over SABR, not over WEB's DASH.
	if (
		known &&
		(known.mode === 'live' || known.mode === 'post-live') &&
		(sabr.mode === 'sabr' || known.protocol === 'dash')
	) {
		return known
	}

	// Live and post-live DVR streams are manifest-backed. Prefer the direct client's DASH when it has one.
	if (sabr.mode !== 'sabr') {
		return known && known.mode !== 'sabr' && known.protocol === 'dash' ? known : sabr
	}

	return known ? { ...sabr, sources: known.sources, airplay: known.airplay } : sabr
}

export { fetchPlayer } from './innertube'

function isLiveOrPostLiveDvr(data: PlayerData): boolean {
	// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
	return Boolean(data.videoDetails?.isLive || data.videoDetails?.isPostLiveDvr)
}

function durationOf(data: PlayerData): number | null {
	const secs = Number(data.streamingData?.adaptiveFormats?.[0]?.approxDurationMs) / 1000

	return Number.isFinite(secs) ? secs : null
}

function mpdManifest(mpd: string): ResolvedPlayback['manifest'] {
	return { kind: 'mpd', mpd }
}

/**
 * Plays from the direct client's plain URLs, or live/post-live DVR manifests. Null when that client can't
 * serve the video, so the caller falls back to SABR.
 *
 * Live streams stay off SABR: the SABR adapter adds UMP parameters (`/ump/1/srfvp/1/alr/yes`) to any
 * URL containing `source/yt_live_broadcast`, which makes googlevideo reject the proxied segment
 * requests with 403.
 */
async function resolveDirect(
	innertube: Innertube,
	videoId: string,
	{ requested, iosDeadline }: { requested?: Protocol; iosDeadline: number },
): Promise<ResolvedPlayback | null> {
	try {
		const response = await fetchPlayer(innertube, videoId, { client: DIRECT_CLIENT })
		// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
		const data = response.data as PlayerData

		if (data.playabilityStatus?.status !== 'OK') {
			return null
		}

		const streaming = data.streamingData

		if (isLiveOrPostLiveDvr(data)) {
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			if (!streaming?.dashManifestUrl && !streaming?.hlsManifestUrl) {
				return null
			}

			return await resolveLiveOrPostLiveDvr(innertube, videoId, data, { requested, iosDeadline })
		}

		const formats = streaming?.adaptiveFormats ?? []

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (streaming?.drmParams || formats.length === 0 || !formats.every((format) => format.url)) {
			return null
		}

		// SABR is the fallback for any video the direct client plays, so it is always on offer.
		const hls = streaming?.hlsManifestUrl

		// Load the signer during resolution: importing it at startup delays canary registration.
		const { airplayMaster } = await import('#/server/airplay-master')
		const airplay = hls === undefined ? null : airplayMaster(videoId, hls)

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		const sources: Protocol[] = hls ? ['dash', 'hls', 'sabr'] : ['dash', 'sabr']

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (requested === 'hls' && hls) {
			return {
				videoId,
				mode: 'direct',
				protocol: 'hls',
				sources,
				manifest: { kind: 'url', url: hls, format: 'hls' },
				durationSecs: durationOf(data),
				live: null,
				drm: null,
				airplay,
				sabr: null,
				poToken: null,
				poTokenMinted: false,
			}
		}

		const mpd = await buildDirectMpd(response, { innertube })

		return {
			videoId,
			mode: 'direct',
			protocol: 'dash',
			sources,
			manifest: mpdManifest(mpd),
			durationSecs: durationOf(data),
			live: null,
			drm: null,
			airplay,
			sabr: null,
			poToken: null,
			poTokenMinted: false,
		}
	} catch (error) {
		invariant.warn('[player]', `${DIRECT_CLIENT} playback failed, falling back to SABR`, error)

		return null
	}
}

/**
 * Live and post-live DVR playback. VISIONOS gives HLS only (capped at 15 min), so ANDROID_VR is asked for
 * its DASH manifest, which has a 12 h DVR window and plain URLs (no PO token); VISIONOS's own DASH is the
 * fallback. IOS is asked in parallel for VP9 levels above ANDROID_VR's video ladder; their live
 * segments use a rotating URL pool alongside DASH's timeline, audio and H.264. Optional IOS
 * enrichment has a short deadline measured from resolution start. DASH is the default
 * for a live stream. Live is never SABR (see `resolveDirect`).
 */
// oxlint-disable-next-line eslint/max-params
async function resolveLiveOrPostLiveDvr(
	innertube: Innertube,
	videoId: string,
	visionos: PlayerData,
	{ requested, iosDeadline }: { requested?: Protocol; iosDeadline: number },
): Promise<ResolvedPlayback> {
	const isLive = visionos.videoDetails?.isLive ?? false
	const mark = rotationMark()

	const [vrResponse, iosResponse] = await Promise.all([
		fetchPlayer(innertube, videoId, { client: 'ANDROID_VR' }).catch(() => null),
		isLive ? fetchLiveVp9(innertube, videoId, iosDeadline) : null,
	])

	// Both requests use parse:false, yielding the raw /player wire shape.
	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const vr = vrResponse?.data as PlayerData | undefined
	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const ios = iosResponse?.data as PlayerData | undefined
	let dash: PlayerData | undefined

	if (vr?.streamingData?.dashManifestUrl !== undefined) {
		dash = vr
	}

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!dash && visionos.streamingData?.dashManifestUrl) {
		dash = visionos
	}

	const playback = await liveFromManifests(
		videoId,
		dash?.streamingData?.dashManifestUrl,
		visionos.streamingData?.hlsManifestUrl,
		isLive,
		dash?.streamingData?.adaptiveFormats?.[0],
		requested,
	)

	if (playback.mode === 'live' && playback.live !== null) {
		playback.live.vp9 = seedLiveVp9(videoId, { ios, vr, mark })
	}

	return playback
}

async function fetchLiveVp9(
	innertube: Innertube,
	videoId: string,
	deadline: number,
): Promise<ApiResponse | null> {
	const remaining = Math.ceil(deadline - performance.now())

	if (remaining <= 0) {
		return null
	}

	// The underlying request retains its own timeout/circuit; late responses never enrich or seed.
	try {
		const response = await withTimeout(
			fetchPlayer(innertube, videoId, { client: 'IOS' }),
			remaining,
		)

		return performance.now() <= deadline ? response : null
	} catch {
		return null
	}
}

/** Keep the manifest's codec at its existing heights: Shaka chooses one codec per resolution. */
function seedLiveVp9(
	videoId: string,
	{ ios, vr, mark }: { ios?: PlayerData; vr?: PlayerData; mark: number },
): LiveVp9Format[] {
	if (ios === undefined || vr === undefined) {
		return []
	}

	const bestHeight = (vr.streamingData?.adaptiveFormats ?? []).reduce(
		(best, format) => Math.max(best, format.height ?? 0),
		0,
	)

	const formats = vp9Formats(ios).filter(({ height }) => height > bestHeight)

	if (formats.length > 0) {
		seedPool(videoId, ios, mark)
	}

	return formats.map(({ itag, width, height, fps, bandwidth, codecs }) => ({
		itag,
		width,
		height,
		fps,
		bandwidth,
		codecs,
	}))
}

// oxlint-disable-next-line eslint/max-params
async function liveFromManifests(
	videoId: string,
	dashManifest: string | undefined,
	hls: string | undefined,
	isLive: boolean,
	format: StreamFormat | undefined,
	requested?: Protocol,
): Promise<ResolvedPlayback> {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const dashUrl = dashManifest && `${dashManifest}/mpd_version/7`
	// Live HLS plays only where the browser plays HLS itself, from the `airplay` master below. In Shaka
	// the segments download, but its transmuxer rejects them (TRANSMUXING_FAILED, 3018, on the main
	// thread too), so the player shows an error instead. The cause is unknown: a synthetic H.264 and
	// AAC segment transmuxes (packages/shaka/scripts/smoke-transmux.ts). HLS stays the fallback when
	// there is no DASH, but isn't offered as a choice next to it.
	const sources: Protocol[] = []

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (dashUrl) {
		sources.push('dash')
	}

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (hls && !(isLive && dashUrl)) {
		sources.push('hls')
	}

	playerInvariant(sources.length, 'Could not find a valid manifest URI')

	// DASH avoids MPEG-TS transmuxing; prefer it for live and post-live DVR, keeping HLS as fallback.
	const preferred: Protocol = requested === 'dash' || requested === 'hls' ? requested : 'dash'
	const protocol = sources.includes(preferred) ? preferred : sources[0]

	const manifest: ResolvedPlayback['manifest'] =
		protocol === 'dash'
			? // oxlint-disable-next-line typescript/no-non-null-assertion
				{ kind: 'url', url: dashUrl!, format: 'dash' }
			: // oxlint-disable-next-line typescript/no-non-null-assertion
				{ kind: 'url', url: hls!, format: 'hls' }

	const { airplayMaster } = await import('#/server/airplay-master')
	const airplay = hls === undefined ? null : airplayMaster(videoId, hls)

	return {
		videoId,
		mode: isLive ? 'live' : 'post-live',
		protocol,
		sources,
		manifest,
		durationSecs: null,
		// The segment length and DVR window belong to the DASH manifest; HLS keeps its native window.
		live:
			protocol === 'dash'
				? {
						segmentSecs: format?.targetDurationSec ?? DEFAULT_SEGMENT_SECS,
						vp9: [],
						// The CDN serves every segment of the broadcast whatever `isLiveDvrEnabled` says.
						dvrWindowSecs: isLive
							? Math.min(MAX_DVR_SECS, format?.maxDvrDurationSec ?? MAX_DVR_SECS)
							: null,
					}
				: null,
		drm: null,
		airplay,
		sabr: null,
		poToken: null,
		poTokenMinted: false,
	}
}

/**
 * WEB client with a PO token: SABR streaming with a server-made session. `requested` only steers a
 * live or post-live DVR stream, which goes on to its manifests (see `liveFromManifests`).
 */
async function resolveSabr(
	innertube: Innertube,
	videoId: string,
	requested?: Protocol,
): Promise<ResolvedPlayback> {
	const poToken = await mintPoToken(videoId).catch((error) => {
		invariant.warn('[player]', 'PO token minting failed, using a cold start token', error)

		return null
	})

	const response = await fetchWebPlayer(innertube, videoId, poToken)
	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const data = response.data as PlayerData

	const status = data.playabilityStatus

	if (status?.status !== 'OK') {
		throw toUnplayable(status, data.videoDetails !== undefined)
	}

	if (
		isLiveOrPostLiveDvr(data) &&
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		(data.streamingData?.dashManifestUrl || data.streamingData?.hlsManifestUrl)
	) {
		return liveFromManifests(
			videoId,
			data.streamingData.dashManifestUrl,
			data.streamingData.hlsManifestUrl,
			data.videoDetails?.isLive ?? false,
			data.streamingData.adaptiveFormats?.[0],
			requested,
		)
	}

	const videoInfo = new YT.VideoInfo([response], innertube.actions, cpn())
	const streaming = videoInfo.streaming_data

	const ustreamerConfig =
		videoInfo.player_config?.media_common_config.media_ustreamer_request_config
			?.video_playback_ustreamer_config

	playerInvariant(
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		streaming?.server_abr_streaming_url && ustreamerConfig,
		'The player response has no SABR streaming data',
	)

	const { client } = innertube.session.context
	const drmParams = data.streamingData?.drmParams

	const mpd = await videoInfo.toDash({
		manifest_options: { is_sabr: true, captions_format: 'vtt', include_thumbnails: false },
	})

	return {
		videoId,
		mode: 'sabr',
		protocol: 'sabr',
		sources: ['sabr'],
		manifest: mpdManifest(mpd),
		durationSecs: durationOf(data),
		live: null,
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		drm: drmParams
			? {
					licenseUrl: `/player/${videoId}/license?drm=${encodeURIComponent(drmParams)}`,
				}
			: null,
		airplay: null,
		sabr: {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			streamingUrl: await innertube.session.player!.decipher(streaming.server_abr_streaming_url),
			ustreamerConfig,
			formats: streaming.adaptive_formats.map(buildSabrFormat),
			clientInfo: {
				osName: client.osName,
				osVersion: client.osVersion,
				// oxlint-disable-next-line unicorn/prefer-number-coercion
				clientName: Number.parseInt(
					// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
					Constants.CLIENT_NAME_IDS[client.clientName as keyof typeof Constants.CLIENT_NAME_IDS],
					10,
				),
				clientVersion: client.clientVersion,
			},
		},
		// Googlevideo backs a client off from the first SABR request without a real token.
		poToken: poToken ?? createColdStartToken(videoId),
		poTokenMinted: poToken !== null,
	}
}

/** WEB /player call, bound to a PO token; `reloadPlaybackContext` refreshes a running SABR session. */
// oxlint-disable-next-line eslint/max-params, typescript/promise-function-async
export function fetchWebPlayer(
	innertube: Innertube,
	videoId: string,
	poToken: string | null,
	reloadPlaybackContext?: ReloadPlaybackContext,
): Promise<ApiResponse> {
	return fetchPlayer(innertube, videoId, {
		playbackContext: {
			contentPlaybackContext: { signatureTimestamp: innertube.session.player?.signature_timestamp },
			...(reloadPlaybackContext && { reloadPlaybackContext }),
		},
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		...(poToken && { serviceIntegrityDimensions: { poToken } }),
	})
}

export function toUnplayable(status: PlayerData['playabilityStatus'], hasDetails = false): Error {
	const reason = status?.reason ?? 'This video is unavailable'

	// Bot detection is our problem, not the video's.
	if (status?.status === 'LOGIN_REQUIRED') {
		return new YoutubeBlockedError(reason, !hasDetails && isBotCheckReason(status.reason))
	}

	// oxlint-disable-next-line eslint/require-unicode-regexp
	return new UnplayableError(reason, /country|region|location/i.test(reason) ? 451 : 404)
}

/** Content playback nonce: `toDash` and the response parser want one, YouTube never sees it. */
function cpn(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 12)
}

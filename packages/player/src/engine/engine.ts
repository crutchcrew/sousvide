// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import shaka from '@crutchcrew/shaka'
import workerUrl from '@crutchcrew/shaka/transmuxer-worker?url'
import { ReloadPlaybackContext } from 'googlevideo/protos'
import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter'
import * as v from 'valibot'

import { Logger, LogLevel } from 'googlevideo/utils'

import type { PlayerAccess, PlayerBackend } from '../backend'
import type { DiagnosticEvent } from '../diagnostics'
import { LOAD_FAILED, PlayerError, playerInvariant, SESSION_EXPIRED } from '../errors'
import type { Playback, Protocol, SabrReload, SabrSession } from '../playback'
import { UpgradeSpliceAbrManager } from './abr-manager'
import {
	AIRPLAY_MIME,
	AIRPLAY_RETURN_DELAY_MS,
	AIRPLAY_TARGET_EVENT,
	isWirelessTarget,
} from './airplay'
import {
	BANDWIDTH_SAVE_INTERVAL_MS,
	connectionKey,
	estimateToSave,
	seedEstimate,
	VOD_DEFAULT_ESTIMATE,
} from './bandwidth-memory'
import {
	BASE_BUFFER_AHEAD_SECS,
	bufferAheadGoal,
	grownBufferAhead,
	STOPPED_CLOCK,
	updatePlayingClock,
	type PlayingClock,
} from './buffer-goal'
import {
	afterDecodeTrip,
	decodeKey,
	onScreenTrack,
	storedDecodeCeiling,
	type DecodeCaps,
	type DecodeLimits,
} from './decode-caps'
import {
	afterFailedProbe,
	afterSmoothAtCap,
	capStep,
	decodeProbe,
	nextSmoothRun,
	recoveredDecodeCaps,
	recoveredDecodeLimits,
	type SmoothRun,
} from './decode-recovery'
import { PlaybackDiagnostics, type DiagnosticsListener } from './diagnostics'
import { frameVerdict, type FrameSample, type FrameVerdict } from './dropped-frames'
import { closePlaylists, loadPlaylists, withoutDateRanges } from './hls'
import { extendLiveDvrTimeline, type TXmlNode } from './live-dvr'
import { addLiveVp9 } from './live-vp9'
import { holdLiveVp9, LATENCY_SAMPLES } from './live-vp9-latency'
import {
	abrRestrictions,
	mpdFrameSizes,
	nominalHeight,
	preferenceHeight,
	qualityLevels,
	sameQuality,
	trackQuality,
	type QualityLevel,
	type QualitySelection,
	type VideoTrack,
} from './quality'
import { HIDDEN_AFTER_MS, hiddenCapApplies, qualityBounds, type Viewing } from './quality-caps'
import { FAST_GOAL_SECS, liveRebufferingGoal, rebufferingGoal } from './rebuffering'
import { isSabrAttestationStall, isSabrEnforcementError, resetSabrSession } from './sabr-session'
import { ShakaPlayerAdapter } from './shaka-adapter'
import { readBandwidth, readDecodeLimits, writeBandwidth, writeDecodeLimits } from './storage'
import { playbackExpiry, urlExpiry } from './url-expiry'

// The googlevideo library's shared logger prints routine SABR progress (delays, redirects) as info.
Logger.getInstance().setLogLevels(LogLevel.ERROR)

let remotePlaybackWrapped = false

/** WebKit can restore a remembered route despite disableRemotePlayback, stopping Shaka's MSE streaming. */
function respectDisabledRemotePlayback() {
	if (remotePlaybackWrapped || !('device' in shaka)) {
		return
	}

	const { device } = shaka

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Shaka's untyped runtime namespace needs a capability check.
	if (typeof device !== 'object' || device === null || !('DeviceFactory' in device)) {
		return
	}

	const factory = device.DeviceFactory

	if (
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Shaka exposes DeviceFactory as an untyped class.
		typeof factory !== 'function' ||
		!('getDevice' in factory) ||
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Skip the workaround if Shaka removes this untyped method.
		typeof factory.getDevice !== 'function'
	) {
		return
	}

	// oxlint-disable-next-line typescript/no-unsafe-call -- The untyped Shaka method was checked for callability above.
	const activeDevice: unknown = factory.getDevice()

	if (
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Check Shaka's untyped singleton before accessing its method.
		typeof activeDevice !== 'object' ||
		activeDevice === null ||
		!('getRemote' in activeDevice) ||
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Skip the workaround if Shaka removes this untyped method.
		typeof activeDevice.getRemote !== 'function'
	) {
		return
	}

	const original = activeDevice.getRemote
	activeDevice.getRemote = (video: HTMLVideoElement) => {
		if (video.disableRemotePlayback) {
			return null
		}

		const remote: unknown = original.call(activeDevice, video)

		return remote
	}

	remotePlaybackWrapped = true
}

function remotePlaybackFields(video: HTMLVideoElement) {
	return {
		disableRemotePlayback: video.disableRemotePlayback,
		wirelessDisabled:
			'webkitWirelessVideoPlaybackDisabled' in video &&
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Non-standard WebKit property must be checked at runtime.
			typeof video.webkitWirelessVideoPlaybackDisabled === 'boolean'
				? video.webkitWirelessVideoPlaybackDisabled
				: undefined,
		wireless: isWirelessTarget(video),
		sources: video.querySelectorAll('source').length,
		currentTime: video.currentTime,
		paused: video.paused,
	}
}

/** Probe for mint availability without changing the token bound to a running SABR session. */
const SABR_PROBE_INTERVAL_MS = 15_000

const SABR_COLD_START_STALL_MS = 15_000

const SABR_ATTESTATION_ERROR =
	"YouTube stopped this stream because the server couldn't verify itself. Try again later."

/** Renew the backend's access this long before it runs out, and retry this often when that fails. */
const ACCESS_RENEW_LEAD_MS = 120_000

const ACCESS_RETRY_MS = 15_000

const ACCESS_RECOVERY_INTERVAL_MS = 60_000

const URL_EXPIRY_RETRY_DELAYS_MS = [2000, 5000, 15_000] as const

const PLAYBACK_POSITION_KEY = 'youtube_playback_positions'

/** Seconds into each video, by video id, where playback last stopped. */
type PlaybackPositions = Record<string, number>

const SAVE_POSITION_INTERVAL_MS = 10_000

const WIDEVINE_DRM_SYSTEM = 'com.widevine.alpha'

// Match Shaka's Apple device detection: all iOS browsers and desktop Safari use WebKit.
const IS_WEBKIT = navigator.vendor.startsWith('Apple')

// Shaka uses ManagedMediaSource whenever it exists (iPhone, iPad, Safari 17+). WebKit then stops buffering about
// 30 s ahead, so the VOD buffer tuning has nothing to gain there.
const USES_MANAGED_MEDIA_SOURCE = 'ManagedMediaSource' in globalThis

// The iPhone has no MediaSource at all, and iOS caps each SourceBuffer at about 105 MB: keep variants at the element size.
const IS_IPHONE_MSE = typeof MediaSource === 'undefined' && USES_MANAGED_MEDIA_SOURCE

/** Auto starts at most at this nominal height and lifts the cap once playback starts. */
const STARTUP_MAX_HEIGHT = 480

/** A resize settles this long before the size cap follows it: a fullscreen transition resizes per frame. */
const RESIZE_SETTLE_MS = 250

const DEFAULT_ABR_CONFIG = {
	enabled: true,
	// Every load replaces it with its seed (`startupBandwidth`).
	defaultBandwidthEstimate: VOD_DEFAULT_ESTIMATE,
	// Reset when playback starts: limiting the resolution initially improves load times.
	restrictions: { maxHeight: STARTUP_MAX_HEIGHT },
	// Switch as soon as the restriction above is lifted.
	switchInterval: 4,
	// Still unreliable.
	useNetworkInformation: false,
	restrictToElementSize: IS_IPHONE_MSE,
	advanced: { minTotalBytes: 128_000, minBytes: 16_000 },
	// Replaced by `#checkDroppedFrames`, which blames the frames on screen (dropped-frames.ts).
	droppedFrames: false,
}

/** How often decoding is checked for dropped frames (Shaka's own interval). */
const FRAME_CHECK_MS = 2000

/** Checks in a row that must fall behind before Auto is capped for the rest of the video. */
const DECODE_CHECKS_BEHIND = 2

/**
 * Live streams ignore progress reports under 32 KB. Samples are timed from the first byte
 * (`client/transfer-time.ts`), but a live stream fetches two or three short segments at once, and a
 * ~100 ms report while they share the link reads a half or a third of it: with Shaka's 16 KB they
 * held a 3 Mbps link at ~1.1 Mbps. One request alone reports 32 KB or more from ~2.6 Mbps up, so
 * the estimate tracks the link above that. Measured on `hz86ovNrfTA`. The total is Shaka's default 128 KB.
 */
const LIVE_ABR_OVERRIDES = {
	advanced: { minTotalBytes: 128_000, minBytes: 32_000 },
}

/**
 * Load-dependent Shaka settings at their VOD values. HLS live uses them too. `rebufferingGoal` is
 * chosen per load and per stall (`client/rebuffering.ts`).
 *
 * `segmentPrefetchLimit: 1` fetches the next segment while the current one appends. It was 0 from
 * 2026-11-16 to 2026-11-17: Shaka kept an init-segment prefetch that a seek aborted, so the seek never
 * ended. Our Shaka build drops aborted prefetches (`packages/shaka/patches/`), and Shaka 5.3 drops
 * failed ones itself.
 */
const VOD_CONFIG = { segmentPrefetchLimit: 1, updatePeriod: -1 }

/** Seconds of media held ahead and behind the playhead, by default and at most. */
const BASE_BUFFER = { ahead: BASE_BUFFER_AHEAD_SECS, behind: 300 }

const DEFAULT_QUALITY = {
	preferred: 'auto',
	cellular: 'auto',
	minimum: '144p',
} satisfies QualityPreferences

const DEFAULT_POSITION = { local: true, resume: null } satisfies PlaybackPosition

/** Behind the playhead we keep this much while the buffer ahead is raised, to stay in the budget. */
const RAISED_BUFFER_BEHIND_SECS = 60

const BUFFER_CHECK_MS = 10_000

/** A live pause longer than this makes the stream stale (the marker stays gray until Go live). */
const STALE_PAUSE_MS = 2000

/** Shaka's error code when the browser refuses more media in the source buffer. */
const QUOTA_EXCEEDED_ERROR = 3017

/** Retry a failed stream silently while the buffer covers the retry delay and the next request. */
const SILENT_RETRY_BUFFER_SECS = 10

const STREAMING_RETRY_DELAYS_MS = [2000, 4000, 8000, 16_000, 30_000]

function secondsBufferedAhead(video: HTMLVideoElement): number {
	const { buffered, currentTime } = video

	for (let index = 0; index < buffered.length; index += 1) {
		if (buffered.start(index) <= currentTime && currentTime < buffered.end(index)) {
			return buffered.end(index) - currentTime
		}
	}

	return 0
}

/** A live stream whose requests keep failing gets a fresh playback at most this often. */
const LIVE_RECOVERY_INTERVAL_MS = 60_000

/** Refresh signed media URLs before their expiry interrupts playback. */
const URL_REFRESH_MARGIN_MS = 5 * 60_000

/** The largest delay setTimeout accepts; a longer one fires immediately. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** Live manifest refreshes failing for this long (Shaka retries each one) mean the URL is dead. */
const LIVE_MANIFEST_OUTAGE_MS = 30_000

const requestUriData = v.tuple([v.string()])

const httpStatusData = v.tuple([v.unknown(), v.number()])

/**
 * The URL of a request that failed for good (a bad status, no response, a timeout) after Shaka's
 * retries; null for any other error. Every network error carries the request URI as its first datum.
 */
function failedRequestUrl(error: shaka.util.Error): URL | null {
	if (error.category !== shaka.util.Error.Category.NETWORK) {
		return null
	}

	const parsed = v.safeParse(requestUriData, error.data)

	if (!parsed.success) {
		return null
	}

	try {
		return new URL(parsed.output[0], location.origin)
	} catch {
		return null
	}
}

function httpStatus(error: shaka.util.Error): number | null {
	if (error.code !== shaka.util.Error.Code.BAD_HTTP_STATUS) {
		return null
	}

	const parsed = v.safeParse(httpStatusData, error.data)

	return parsed.success ? parsed.output[1] : null
}

/** What the viewer sees of a failure. Only a `PlayerError` is worded for them; the caller logs the rest. */
function errorMessage(cause: unknown) {
	if (cause instanceof shaka.util.Error) {
		return `Playback failed (Shaka ${cause.code})`
	}

	return cause instanceof PlayerError ? cause.message : 'Playback failed'
}

export type PlaybackStatus = 'loading' | 'ready' | 'buffering' | 'error'

interface PlaybackReload {
	paused: boolean
	cause?: 'sabr-probe' | 'url-expiry'
}

/** Where a load picks up, and whether it stays paused. */
interface Resume {
	start: number | undefined
	paused: boolean
}

/** `HTMLMediaElement.HAVE_NOTHING`: no metadata, so the element knows no position. */
const HAVE_NOTHING = 0

/** Seconds behind the seek range end that still count as the live edge, before any stall. */
const LIVE_EDGE_SLACK_SECS = 10

/** The slack never grows past this, however long playback has stalled. */
const LIVE_EDGE_MAX_SLACK_SECS = 60

export interface TimeRange {
	readonly start: number
	readonly end: number
}

export interface PlayerEvents {
	onStatus?: (status: PlaybackStatus) => void
	onError?: (message: string) => void
	/** Known once a load resolves: live streams get the live button and a moving seek range. */
	onLive?: (live: boolean) => void
	onQualityLevels?: (levels: QualityLevel[], selected: QualitySelection | null) => void
	/** Fires when the audio languages change. */
	onTracks?: (tracks: TrackInfo) => void
	onPlaybackRate?: (rate: number) => void
	/** The protocol in use and every one the video can be played over. */
	onProtocol?: (protocol: Protocol, sources: Protocol[]) => void
}

export interface AudioLanguage {
	language: string
	active: boolean
}

export interface TrackInfo {
	audioLanguages: AudioLanguage[]
}

/** The server's saved position for one video; applies to that video only. */
interface PlaybackPosition {
	local: boolean
	resume: ResumePosition | null
}

export interface ResumePosition {
	videoId: string
	seconds: number
}

/** The viewer's quality settings (`1080p`, `auto`, `max`); `cellular` applies on a cellular connection. */
export interface QualityPreferences {
	preferred: string
	cellular: string
	minimum: string
}

function readStorage<T>(key: string, fallback: T): T {
	try {
		const value = localStorage.getItem(key)

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions, anti-slop/require-safety-comment-for-type-assertion
		return value ? (JSON.parse(value) as T) : fallback
	} catch {
		return fallback
	}
}

function writeStorage(key: string, value: PlaybackPositions) {
	try {
		localStorage.setItem(key, JSON.stringify(value))
	} catch {
		// Storage is only a convenience.
	}
}

function getPlaybackPosition(videoId: string): number {
	return readStorage<PlaybackPositions>(PLAYBACK_POSITION_KEY, {})[videoId] ?? 0
}

function savePlaybackPosition(videoId: string, time: number) {
	if (!videoId || time < 1) {
		return
	}

	const positions = readStorage<PlaybackPositions>(PLAYBACK_POSITION_KEY, {})
	positions[videoId] = time
	writeStorage(PLAYBACK_POSITION_KEY, positions)
}

/** Playback doesn't resume within the last share of a video: the viewer has all but finished it. */
const RESUME_CUTOFF_RATIO = 0.95

/**
 * Plays a YouTube video with Shaka Player. The server resolves the streams (direct, SABR, live or
 * post-live); this configures Shaka for that mode. Everything the engine asks the server goes
 * through its `PlayerBackend`, which also routes the requests that would talk to Google.
 */
export class Player {
	readonly #events: PlayerEvents
	readonly #video: HTMLVideoElement
	readonly #backend: PlayerBackend

	#player: shaka.Player | null = null
	/** The ABR manager Shaka last built (`abrFactory`), to clear the buffer on a decode trip. */
	#abr: UpgradeSpliceAbrManager | null = null
	#sabr: SabrStreamingAdapter | null = null
	readonly #diagnosticsListener: DiagnosticsListener | undefined
	#diagnostics: PlaybackDiagnostics | null = null
	readonly #position: PlaybackPosition
	#savePositionTimer: ReturnType<typeof setInterval> | null = null
	#cleanupLiveMonitor: (() => void) | null = null

	#videoId = ''
	#isLive = false
	#liveVp9Held = false
	#liveLatencies: number[] = []
	#latencyObserver: PerformanceObserver | null = null
	/** The `playback` part of the watch document for the loaded video. */
	#playback: Playback | null = null
	#airplay = false
	#airplayReturnTimer: ReturnType<typeof setTimeout> | undefined
	#protocolBeforeAirplay: Protocol | undefined
	#loadId = 0
	#loadingId: number | null = null
	/** The AirPlay start whose receiver has no metadata yet; it plays the video then. */
	#receiverLoadId: number | null = null
	#airplayRequested = false
	/** The Shaka player taking the element, which `#player` holds once it has it. */
	#attaching: Promise<void> | null = null
	/** Aborted on dispose: the video element outlives the engine. */
	readonly #listeners = new AbortController()
	#disposed = false
	/** Aborted when the load that asked for a playback is replaced, or on dispose. */
	#loadAbort: AbortController | null = null
	/** The backend's access, renewed before it runs out (`PlayerAccess`). */
	#accessTimer: ReturnType<typeof setTimeout> | undefined
	#accessRenewal: { loadId: number; promise: Promise<boolean> } | null = null
	#accessLost = false
	#accessRecoveredAt = Number.NEGATIVE_INFINITY
	#urlsRecoveredAt = Number.NEGATIVE_INFINITY
	#urlExpiryRetryTimer: ReturnType<typeof setTimeout> | undefined
	#urlExpiryRetryAttempts = 0
	#manualQuality: QualitySelection | null = null
	#qualityLevels: QualityLevel[] = []
	readonly #minimumHeight: number
	readonly #quality: QualityPreferences
	/** The ABR restrictions last configured, so an unchanged set costs no `configure()` call. */
	#appliedRestrictions = ''
	#qualityRecoveryAttempted = false
	#lastQualityDiagnostics: string | null = null
	#startup = true
	/** A protocol switch kept the manual quality: pick it on the new tracks once they are known. */
	#reselectManual = false
	/** Set while Shaka's `load()` runs, the one that set it: see `selectQuality`. */
	#shakaLoad: object | null = null
	/** A quality the viewer picked while Shaka loads, applied once it is done: see `selectQuality`. */
	#queuedQuality: { quality: QualitySelection | null } | null = null
	/** The HLS variant a pick waits to switch to, while its playlists load: see `loadPlaylists`. */
	#pendingTrack: { id: number } | null = null
	/** What the last load resumes: see `#unreached`. */
	#resume: Resume | null = null
	/** A load unloaded the element and has not yet started the new stream as `#resume` says. */
	#resumePending = false
	/** Auto stays below this nominal height once decoding fell behind at it (this video only). */
	#decodeCeiling = Infinity
	/** What earlier videos showed this device can't decode (decode-caps.ts), read on each load. */
	#decodeLimits: DecodeLimits = { caps: [], strikes: [], probes: [] }
	/** Names this video's load in a strike, so only another load confirms it (decode-caps.ts). */
	#loadToken = ''
	/** The stored caps raised one step for the rest of this video, to try it (`decodeProbe`). */
	#decodeProbe: DecodeCaps | null = null
	/** How long the variant on screen has played without falling behind, to probe or lift a cap. */
	#smoothRun: SmoothRun | null = null
	/** The page has been hidden for `HIDDEN_AFTER_MS` (quality-caps.ts). */
	#hiddenLong = false
	#hiddenTimer: ReturnType<typeof setTimeout> | undefined
	/** The video started by itself and nobody has acted on the page since (quality-caps.ts). */
	#autoplayed = false
	/** One pending re-application of the viewing caps, so changes that coincide cost one `configure()`. */
	#viewingTimer: ReturnType<typeof setTimeout> | undefined
	/** Checks frames every `FRAME_CHECK_MS` from the end of a load, so none blames the last video's. */
	#frameCheck: ReturnType<typeof setInterval> | undefined
	#frameSample: FrameSample | null = null
	/** Consecutive frame checks that fell behind; one alone may be a hiccup (a busy machine). */
	#framesBehind = 0
	/** Seconds spent buffering since the last reset, and when the current stall began. */
	#stallSecs = 0
	#stallStart: number | null = null
	#sabrStallTimer: ReturnType<typeof setTimeout> | undefined
	#streamingRetryTimer: ReturnType<typeof setTimeout> | undefined
	#networkRecoveryPending: number | null = null
	#networkRecoveryTimer: ReturnType<typeof setInterval> | undefined
	#networkRecoveryProbe: Promise<void> | null = null
	#networkRecoveredAt = Number.NEGATIVE_INFINITY
	#streamingRetryAttempts = 0
	#streamingRetryPending = false
	#sabrEnforcementRecoveryAttempted = false
	/** Survives same-video reloads so a SABR fallback cannot loop back from DASH. */
	#forbiddenSabrSwitchAttempted = false
	#sabrRecoveryAttempted = false
	#sabrProbeAttempted = false
	#sabrProbeReloading = false
	#sabrProbeAbort: AbortController | null = null
	/** When the last stall began (or the load did): a connection is stable a minute after it. */
	#lastStallAt = 0
	/** When playback was paused, and whether a pause made the live stream stale. */
	#pausedAt: number | null = null
	#stale = false
	/** When a live stream last reloaded its playback after failing requests. */
	#liveRecoveredAt = Number.NEGATIVE_INFINITY
	/** The next attempt of a live recovery whose reload failed; any newer load cancels it. */
	#liveRecoveryTimer: ReturnType<typeof setTimeout> | undefined
	#liveRefreshTimer: ReturnType<typeof setTimeout> | undefined
	/** When the live manifest's refreshes started failing; null once one is parsed again. */
	#manifestFailedAt: number | null = null
	#bufferTimer: ReturnType<typeof setInterval> | null = null
	#bandwidthTimer: ReturnType<typeof setInterval> | null = null
	/*
	 * What the playing load's estimate started from (Shaka reports it until it has samples), or null
	 * when that load has nothing left to save: it was saved before the next load re-seeded, or it
	 * isn't played by Shaka.
	 */
	#bandwidthSeed: number | null = null
	/** When `navigator.connection` last reported a change; saves wait until the estimate catches up. */
	#connectionChangedAt: number | null = null
	/** Set by a quota error: the browser can't hold more, so the buffer stays at its base size. */
	#bufferCapped = false
	/** The goal last configured, so an unchanged one costs no `configure()` call. */
	#bufferAhead: number = BASE_BUFFER.ahead
	/** This video's playing time, which grows the VOD buffer goal (`bufferAheadGoal`). */
	#playingClock: PlayingClock = STOPPED_CLOCK
	/** This load's live `rebufferingGoal`, or null for a VOD. */
	#liveRebufferingGoal: number | null = null
	/** The `rebufferingGoal` last configured, so an unchanged one costs no `configure()` call. */
	#rebufferingGoal = FAST_GOAL_SECS

	/**
	 * Plays into `video`, which the caller owns: no DOM is created here. `diagnostics`: playback is
	 * opted into diagnostics, which it hands each load's events to.
	 */
	// oxlint-disable-next-line eslint/max-params
	public constructor(
		video: HTMLVideoElement,
		backend: PlayerBackend,
		events: PlayerEvents = {},
		quality: QualityPreferences = DEFAULT_QUALITY,
		position: PlaybackPosition = DEFAULT_POSITION,
		diagnostics?: DiagnosticsListener,
	) {
		this.#backend = backend
		this.#diagnosticsListener = diagnostics
		this.#scheduleAccessRenewal()
		this.#position = position
		this.#video = video
		this.#events = events
		this.#quality = quality
		const minimum = preferenceHeight(quality.minimum)
		this.#minimumHeight = Number.isFinite(minimum) ? minimum : 144
		this.#watchViewing(video, this.#listeners.signal)
		this.#watchWake(video, this.#listeners.signal)
	}

	/**
	 * The video started by itself (a queue or autoplay advance): Auto stays at or below 720p until
	 * the first input on the page, as YouTube's autoplayed next video does. Call before `load()`.
	 */
	public markAutoplayed(): void {
		this.#autoplayed = true
	}

	public qualityLevels(): QualityLevel[] {
		return this.#qualityLevels
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public selectQuality(quality: QualitySelection | null) {
		if (!this.#player) {
			return
		}

		this.#autoplayed = false

		/* Inside load(), configure() or selectVariantTrack() can break Shaka's first variant choice
		 * (see `#refreshQualityLevels`). The menu shows the pick now; the load applies it when done. */
		if (this.#shakaLoad !== null) {
			this.#queuedQuality = { quality }
			this.#publishQuality()

			return
		}

		// A pick queued in a load that was replaced is older than this one.
		this.#queuedQuality = null
		this.#pendingTrack = null
		this.#manualQuality = quality && { height: quality.height, fps: quality.fps }
		this.#applyQualityMode(this.#startup)

		if (quality !== null) {
			this.#selectTrack(quality)
		}

		this.#publishQuality()
	}

	#selectTrack(quality: QualitySelection) {
		const variants = this.#player?.getVariantTracks() ?? []
		const active = variants.find((variant) => variant.active)

		const candidates = variants.filter((variant) => {
			const variantQuality = trackQuality(variant)

			return variantQuality !== null && sameQuality(variantQuality, quality)
		})

		// Keep the playing dub: prefer its audio stream, then its language, then any variant.
		const pool =
			[
				candidates.filter(
					(variant) =>
						active !== undefined && active.audioId !== null && variant.audioId === active.audioId,
				),
				candidates.filter((variant) => variant.language === active?.language),
				candidates,
			].find((group) => group.length > 0) ?? []

		const track = pool.toSorted((a, b) => b.bandwidth - a.bandwidth).at(0)

		if (!this.#player || !track) {
			return
		}

		if (this.#playback?.protocol === 'hls') {
			this.#switchHlsTrack(this.#player, track).catch((error) => {
				invariant.warn('[player]', 'quality change failed', error)
			})
		} else {
			switchTrack(this.#player, track)
		}
	}

	/** Switches once the track's playlists are in, unless a newer pick or load came first. */
	async #switchHlsTrack(player: shaka.Player, track: shaka.extern.Track) {
		const pending = { id: track.id }
		this.#pendingTrack = pending
		// Shaka keeps the manifest object for the whole load, and a new load drops the pick.
		const loaded = { player, manifest: player.getManifest() }
		await loadPlaylists(loaded, track.id, () => this.#pendingTrack === pending)

		if (this.#pendingTrack === pending) {
			this.#pendingTrack = null
			/* Not unpinned as in `switchTrack`: that makes Shaka fetch the playlists again. The pin goes on
			 * the way back to Auto (`#applyQualityMode`). */
			player.selectVariantTrack(track, true)
		} else {
			closePlaylists(loaded, track.id, this.#pendingTrack)
		}
	}

	/** The preference for the current connection, read on every use: the connection can change. */
	#preference(): string {
		return isCellular() ? this.#quality.cellular : this.#quality.preferred
	}

	/**
	 * The restrictions over `tracks` (none before the manifest is parsed), from `qualityBounds`
	 * (quality-caps.ts): Auto's caps and floor, or for a `manual` pick only the floor. `startup` adds
	 * the startup cap; `decodeCaps` are the kept decode caps (decode-caps.ts) to hold Auto by.
	 */
	#restrictions(
		startup: boolean,
		tracks: readonly RestrictedTrack[],
		{
			manual = false,
			decodeCaps = this.#decodeProbe ?? this.#decodeLimits.caps,
		}: { manual?: boolean; decodeCaps?: DecodeCaps } = {},
	) {
		/* While the live VP9 levels are held (live-vp9-latency.ts), Auto stays on the H.264 ladder
		 * below them. */
		const allowed =
			this.#liveVp9Held && !manual
				? tracks.filter((track) => track.originalVideoId?.startsWith('live-vp9-') !== true)
				: tracks

		// What earlier videos showed this device can't decode, over this video's variants.
		const storedCeiling = storedDecodeCeiling(allowed, decodeCaps, Date.now())

		const bounds = qualityBounds({
			manual,
			preference: this.#preference(),
			minimum: this.#minimumHeight,
			tracks: allowed,
			startupCeiling: startup ? STARTUP_MAX_HEIGHT : Infinity,
			decodeCeiling: Math.min(this.#decodeCeiling, storedCeiling),
			viewing: this.#viewing(),
		})

		return abrRestrictions(allowed, bounds)
	}

	/** What the viewing caps read, measured now. */
	#viewing(): Viewing {
		const video = this.#video
		const width = Math.round(video.clientWidth * globalThis.devicePixelRatio)
		const height = Math.round(video.clientHeight * globalThis.devicePixelRatio)

		return {
			hiddenLong: this.#hiddenLong,
			autoplayed: this.#autoplayed,
			// An element without a box (not laid out yet, or display: none) says nothing about the picture.
			element: width > 0 && height > 0 ? { width, height } : null,
			elsewhere:
				this.#airplay ||
				isWirelessTarget(video) ||
				('pictureInPictureElement' in document && document.pictureInPictureElement === video) ||
				// WebKit's picture-in-picture and native fullscreen, which don't resize the element.
				('webkitPresentationMode' in video && video.webkitPresentationMode !== 'inline') ||
				('remote' in video && video.remote.state === 'connected'),
		}
	}

	/**
	 * Re-applies the viewing caps after `delayMs`. Coinciding changes share the one pending call, and
	 * a load in progress defers it: `configure()` during a load enables ABR before Shaka has a
	 * variant. A load reads the caps itself when it configures. AirPlay skips it: entering unloads the
	 * stream outside a load (the AirPlay event that schedules this also starts that unload), the
	 * receiver plays its own stream, and leaving reloads, which reads the caps.
	 */
	#scheduleViewing(delayMs: number) {
		clearTimeout(this.#viewingTimer)
		this.#viewingTimer = setTimeout(() => {
			if (this.#airplay) {
				return
			}

			if (this.#loadingId === null) {
				this.#applyQualityMode(this.#startup)
			} else {
				this.#scheduleViewing(RESIZE_SETTLE_MS)
			}
		}, delayMs)
	}

	/**
	 * Tracks what the viewing caps read (quality-caps.ts): how long the page has been hidden, the first
	 * input after an autoplayed start, the element's size and where the picture plays.
	 */
	#watchViewing(video: HTMLVideoElement, signal: AbortSignal) {
		const onVisibility = () => {
			clearTimeout(this.#hiddenTimer)

			if (document.visibilityState === 'hidden') {
				this.#hiddenTimer = setTimeout(() => {
					this.#hiddenLong = true
					this.#scheduleViewing(0)
				}, HIDDEN_AFTER_MS)
			} else if (this.#hiddenLong) {
				this.#hiddenLong = false
				this.#scheduleViewing(0)
			}
		}

		const onInput = () => {
			if (this.#autoplayed) {
				this.#autoplayed = false
				this.#scheduleViewing(0)
			}
		}

		const onPlace = () => {
			this.#scheduleViewing(0)
		}

		document.addEventListener('visibilitychange', onVisibility, { signal })
		onVisibility()

		for (const type of ['pointerdown', 'keydown']) {
			document.addEventListener(type, onInput, { capture: true, signal })
		}

		for (const type of [
			'enterpictureinpicture',
			'leavepictureinpicture',
			'webkitpresentationmodechanged',
			AIRPLAY_TARGET_EVENT,
		]) {
			video.addEventListener(type, onPlace, { signal })
		}

		if ('remote' in video) {
			for (const type of ['connect', 'disconnect']) {
				video.remote.addEventListener(type, onPlace, { signal })
			}
		}

		if ('ResizeObserver' in globalThis) {
			const resize = new ResizeObserver(() => {
				this.#scheduleViewing(RESIZE_SETTLE_MS)
			})

			resize.observe(video)
			signal.addEventListener('abort', () => {
				resize.disconnect()
			})
		}

		this.#watchPixelRatio(signal)

		signal.addEventListener('abort', () => {
			clearTimeout(this.#hiddenTimer)
			clearTimeout(this.#viewingTimer)
		})
	}

	/**
	 * Re-measures the size cap when `devicePixelRatio` changes: moving the window to a screen of
	 * another density, or zooming, leaves the CSS box (all the ResizeObserver sees) as it was. A
	 * resolution query matches one ratio, so each change registers a query for the new one.
	 */
	#watchPixelRatio(signal: AbortSignal) {
		if (!('matchMedia' in globalThis) || signal.aborted) {
			return
		}

		globalThis.matchMedia(`(resolution: ${globalThis.devicePixelRatio}dppx)`).addEventListener(
			'change',
			() => {
				this.#scheduleViewing(RESIZE_SETTLE_MS)
				this.#watchPixelRatio(signal)
			},
			{ once: true, signal },
		)
	}

	#applyQualityMode(startup: boolean) {
		if (!this.#player) {
			return
		}

		const tracks = this.#player.getVariantTracks()

		const restrictions = this.#restrictions(startup, tracks, {
			manual: this.#manualQuality !== null,
		})

		const applied = JSON.stringify([this.#manualQuality === null, restrictions])

		if (applied === this.#appliedRestrictions) {
			return
		}

		this.#appliedRestrictions = applied
		const enabled = this.#manualQuality === null
		const backToAuto = enabled && !this.#player.getConfiguration().abr.enabled
		this.#player.configure({ abr: { enabled, restrictions } })

		/* An HLS pick stays pinned to its codec (see `#switchHlsTrack`). Shaka drops the pin here, but only
		 * after ABR has chosen within it, and ABR may not choose again for long: this makes it. */
		if (backToAuto && this.#playback?.protocol === 'hls') {
			this.#abr?.trySuggestStreams()
		}
	}

	/** Keeps a VOD's estimate for the next video, under the connection it is on (storage.ts). */
	#saveBandwidth() {
		if (!this.#player || this.#playback === null || this.#bandwidthSeed === null) {
			return
		}

		const estimate = estimateToSave({
			estimate: this.#player.getStats().estimatedBandwidth,
			seed: this.#bandwidthSeed,
			live: this.#isLive,
			connectionChangedAt: this.#connectionChangedAt,
			now: Date.now(),
		})

		if (estimate !== null) {
			writeBandwidth(currentConnectionKey(), estimate)
		}
	}

	/** Saves the load's estimate a last time; nothing more is saved for it. */
	#finishBandwidth() {
		this.#saveBandwidth()
		this.#bandwidthSeed = null
	}

	/** Saves a VOD's estimate every 30 s, so a closed or crashed tab still leaves a recent one. */
	#startSavingBandwidth() {
		this.#bandwidthTimer = setInterval(() => {
			if (this.#loadingId === null) {
				this.#saveBandwidth()
			}
		}, BANDWIDTH_SAVE_INTERVAL_MS)
	}

	/**
	 * Caps Auto below the size on screen when decoding drops too many of its frames, and counts a
	 * strike toward a cap for later videos (decode-caps.ts). A manual pick is the viewer's call, so it
	 * caps nothing; it only shows whether the device decodes a size above a kept cap. Smooth play
	 * at a kept cap tries the next height up, and smooth play above one raises it.
	 */
	#checkDroppedFrames() {
		const previous = this.#frameSample
		this.#frameSample = this.#sampleFrames()

		if (previous === null || this.#frameSample === null) {
			return
		}

		const verdict = frameVerdict(previous, this.#frameSample)
		const key = this.#onScreenKey()
		const height = nominalHeight(this.#video.videoWidth, this.#video.videoHeight)

		this.#smoothRun =
			key === null ? null : nextSmoothRun(this.#smoothRun, { key, height, verdict }, FRAME_CHECK_MS)

		if (this.#manualQuality === null) {
			this.#framesBehind = verdict === 'behind' ? this.#framesBehind + 1 : 0

			if (this.#framesBehind >= DECODE_CHECKS_BEHIND) {
				this.#framesBehind = 0
				this.#decodeCeiling = height - 1
				this.#recordDecodeTrip(key, height)
				this.#applyDecodeCeiling()

				return
			}

			this.#probeAboveCap(verdict, height)
		} else {
			this.#framesBehind = 0
		}

		this.#raiseRecoveredCap()
	}

	/*
	 * Applies a lower decode ceiling, clearing what is buffered past the 10 s safe margin. Unlike
	 * other downgrades, the media buffered ahead is the size that drops frames, and it could last
	 * minutes (`#bufferAhead`).
	 */
	#applyDecodeCeiling() {
		const apply = () => {
			this.#applyQualityMode(this.#startup)
		}

		if (this.#abr === null) {
			apply()
		} else {
			this.#abr.clearingSwitches(apply)
		}
	}

	/** Starts the frame checks for a load that has finished; `#resetQualityState` stops them. */
	#startFrameChecks() {
		clearInterval(this.#frameCheck)
		this.#frameSample = null
		this.#frameCheck = setInterval(() => {
			this.#checkDroppedFrames()
		}, FRAME_CHECK_MS)
	}

	/**
	 * The key (decode-caps.ts) of the variant on screen; null when it isn't known. Without a frame
	 * rate the key's class is a guess, and a 60 fps variant blamed as 30 fps would cap the wrong key.
	 */
	#onScreenKey(): string | null {
		const track = onScreenTrack(this.#player?.getVariantTracks() ?? [], {
			width: this.#video.videoWidth,
			height: this.#video.videoHeight,
		})

		return track === null || (track.frameRate ?? 0) <= 0
			? null
			: decodeKey(track.videoCodec, track.frameRate)
	}

	/**
	 * Counts a fall behind of `key` at the nominal `height`: a strike, or a cap for later videos once
	 * another load fell behind too. Above the stored caps while Auto tries the next height, it is
	 * also a failed try, which backs off (decode-recovery.ts). Storage is read again first, so
	 * another tab's limits since this load aren't overwritten.
	 */
	#recordDecodeTrip(key: string | null, height: number) {
		if (key === null) {
			return
		}

		const now = Date.now()

		const probeFailed =
			this.#decodeProbe !== null &&
			height >
				storedDecodeCeiling(this.#player?.getVariantTracks() ?? [], this.#decodeLimits.caps, now)

		const limits = afterDecodeTrip(
			readDecodeLimits(now),
			{ key, height, load: this.#loadToken },
			now,
		)

		this.#decodeLimits = probeFailed ? afterFailedProbe(limits, key, now) : limits
		writeDecodeLimits(this.#decodeLimits)
	}

	/**
	 * Counts clean, smooth play while Auto is held at the stored caps toward trying the next height,
	 * over every load, and lets Auto try it, once per video, when that is due (decode-recovery.ts).
	 */
	#probeAboveCap(verdict: FrameVerdict, height: number) {
		if (
			this.#decodeProbe !== null ||
			verdict !== 'smooth' ||
			this.#decodeLimits.caps.length === 0
		) {
			return
		}

		const tracks = this.#player?.getVariantTracks() ?? []
		const now = Date.now()
		const step = capStep(tracks, this.#decodeLimits.caps, now)

		if (step === null || height !== step.top || !this.#heldByStoredCaps(tracks)) {
			return
		}

		// Read again before adding: another tab may have changed the limits since this load.
		const stored = readDecodeLimits(now)
		this.#decodeLimits = afterSmoothAtCap(
			stored,
			{ keys: step.keys, elapsedMs: FRAME_CHECK_MS },
			now,
		)

		// Once every key has its 10 minutes the time stops growing: no write every 2 s while it waits.
		if (JSON.stringify(this.#decodeLimits) !== JSON.stringify(stored)) {
			writeDecodeLimits(this.#decodeLimits)
		}

		const probe = decodeProbe(this.#decodeLimits, step, now)

		if (probe !== null) {
			this.#decodeProbe = probe
			this.#applyQualityMode(this.#startup)
		}
	}

	/** Auto's ceiling comes from the stored caps: without them, nothing else would hold it as low. */
	#heldByStoredCaps(tracks: readonly RestrictedTrack[]): boolean {
		const held = this.#restrictions(this.#startup, tracks)
		const free = this.#restrictions(this.#startup, tracks, { decodeCaps: [] })

		return held.maxHeight < free.maxHeight
	}

	/**
	 * Raises a kept cap once its key has played above it for `RECOVERY_MS` without falling behind: a
	 * manual pick, or Auto trying the next height (`#probeAboveCap`).
	 */
	#raiseRecoveredCap() {
		const run = this.#smoothRun
		const now = Date.now()

		if (run === null || recoveredDecodeCaps(this.#decodeLimits.caps, run, now) === null) {
			return
		}

		// Read again before raising: another tab may have changed the limits since this load.
		const stored = readDecodeLimits(now)
		const recovered = recoveredDecodeLimits(stored, run, now)
		this.#smoothRun = null
		this.#decodeLimits = recovered ?? stored

		if (recovered) {
			writeDecodeLimits(this.#decodeLimits)
		}
	}

	/**
	 * Null while dropped frames say nothing about decoding: a hidden page or fast playback drops them
	 * by design, and AirPlay plays on the receiver.
	 */
	#sampleFrames(): FrameSample | null {
		const video = this.#video

		if (
			!('getVideoPlaybackQuality' in video) ||
			document.visibilityState !== 'visible' ||
			video.paused ||
			video.playbackRate > 1 ||
			this.#airplay
		) {
			return null
		}

		const { droppedVideoFrames, totalVideoFrames } = video.getVideoPlaybackQuality()

		return { dropped: droppedVideoFrames, total: totalVideoFrames, height: video.videoHeight }
	}

	#publishQuality() {
		const selected =
			this.#queuedQuality === null ? this.#manualQuality : this.#queuedQuality.quality

		this.#events.onQualityLevels?.(this.qualityLevels(), selected)
	}

	#refreshQualityLevels(trigger: NonNullable<DiagnosticEvent['trigger']>) {
		if (!this.#player) {
			return
		}

		const tracks = this.#player.getVariantTracks()
		this.#qualityLevels = qualityLevels(tracks, this.#minimumHeight)

		/*
		 * Restrictions map nominal heights through the tracks, so they follow every track change, but
		 * not on 'streaming': Shaka fires it inside load() before choosing a variant. configure() there
		 * hands ABR the variants early, so Shaka's own first choice sees no change, returns null and
		 * load() throws "null is not an object (evaluating 'c.video')", or "… 'audio'" when ABR switched
		 * meanwhile. The 'loaded' refresh after load() applies them.
		 */
		if (trigger !== 'streaming') {
			this.#applyQualityMode(this.#startup)
		}

		const manual = this.#manualQuality

		/* A reload re-picks the kept quality once load() is done and the new tracks exist; until then,
		 * wait. Shaka ignores selectVariantTrack() before that, and the configure() calls of a pick break
		 * the load as above. */
		const loading = this.#loadingId !== null && trigger !== 'loaded'
		const waiting = this.#reselectManual && (loading || tracks.length === 0)

		if (manual !== null && trigger !== 'streaming' && !waiting) {
			if (!this.#qualityLevels.some((level) => sameQuality(level, manual))) {
				this.#manualQuality = null
				this.#pendingTrack = null
				this.#applyQualityMode(this.#startup)
			} else if (this.#reselectManual) {
				this.#selectTrack(manual)
			}

			this.#reselectManual = false
		}

		this.#publishQuality()

		const diagnosticPayload = {
			levels: this.qualityLevels().length,
			tracks: tracks.length,
			withHeight: tracks.filter(({ height }) => (height ?? 0) > 0).length,
			sourceBelowMinimum:
				this.#qualityLevels.length > 0 &&
				this.#qualityLevels.every(({ height }) => height < this.#minimumHeight),
			remote: this.#player.isRemotePlayback(),
			remoteState: 'remote' in this.#video ? this.#video.remote.state : undefined,
			loadMode: this.#player.getLoadMode(),
		}

		const serializedPayload = JSON.stringify(diagnosticPayload)

		if (serializedPayload !== this.#lastQualityDiagnostics) {
			this.#lastQualityDiagnostics = serializedPayload
			this.#diagnostics?.record('quality-levels', { ...diagnosticPayload, trigger })
		}
	}

	public audioLanguages(): AudioLanguage[] {
		const languages = new Map<string, boolean>()

		for (const { language, active } of this.#player?.getAudioTracks() ?? []) {
			languages.set(language, (languages.get(language) ?? false) || active)
		}

		return [...languages].map(([language, active]) => ({ language, active }))
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public selectAudioLanguage(language: string) {
		const track = this.#player
			?.getAudioTracks()
			.find((candidate) => candidate.language === language)

		if (!this.#player || !track) {
			return
		}

		this.#player.selectAudioTrack(track)

		// A quality that still waits for its playlists was picked in the old language: pick it again.
		if (this.#pendingTrack !== null && this.#manualQuality !== null) {
			this.#selectTrack(this.#manualQuality)
		}

		this.#publishTracks()
	}

	/** Frames per second of the variant on screen; null when the manifest doesn't say. */
	public frameRate(): number | null {
		const { videoWidth: width, videoHeight: height } = this.#video
		const tracks = this.#player?.getVariantTracks() ?? []
		const track = onScreenTrack(tracks, { width, height }) ?? tracks.find(({ active }) => active)
		const rate = track?.frameRate ?? 0

		return rate > 0 ? rate : null
	}

	public get playbackRate(): number {
		return this.#video.playbackRate
	}

	public set playbackRate(rate: number) {
		this.#video.playbackRate = rate
		// While Shaka buffers it holds the video at 0, so the video's own event says nothing of this rate.
		this.#events.onPlaybackRate?.(rate)
	}

	#publishTracks() {
		if (!this.#player) {
			return
		}

		this.#events.onTracks?.({ audioLanguages: this.audioLanguages() })
	}

	/**
	 * Where the viewer is, in seconds. A reload empties the element, which reads 0 until the new
	 * stream has started, so until then it is where that stream will start: null when not known.
	 */
	public position(): number | null {
		const unreached = this.#unreached()

		return unreached === null ? this.#video.currentTime : (unreached.start ?? null)
	}

	/**
	 * A load is under way, here or on an AirPlay receiver, or a live stream's next attempt is, which
	 * can still start the video. The status doesn't tell: it may say `ready` during a load, as Shaka
	 * lets go of the last stream.
	 */
	public get loading(): boolean {
		return (
			this.#loadingId !== null ||
			this.#receiverLoadId === this.#loadId ||
			this.#liveRecoveryTimer !== undefined
		)
	}

	/**
	 * Keeps a video that was stopped for good paused when an AirPlay receiver leaves. One that failed to
	 * start leaves the element paused, so no `pause` event tells `#resume`.
	 */
	public stayPaused(): void {
		if (this.#airplay && this.#resume !== null) {
			this.#resume.paused = true
		}
	}

	/** The range playback can seek to; live streams move it. Empty before a load. */
	public seekRange(): TimeRange {
		if (this.#airplay) {
			const { seekable } = this.#video

			return seekable.length > 0
				? { start: seekable.start(0), end: seekable.end(seekable.length - 1) }
				: { start: 0, end: 0 }
		}

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (!this.#player?.getAssetUri()) {
			return { start: 0, end: 0 }
		}

		return this.#player.seekRange()
	}

	/**
	 * Seconds behind the seek range end that still count as the live edge: every second spent
	 * stalled leaves playback a second further behind, so the edge widens by the measured stall time.
	 */
	public liveEdgeSlack(): number {
		const ongoing = this.#stallStart === null ? 0 : (performance.now() - this.#stallStart) / 1000

		return Math.min(LIVE_EDGE_SLACK_SECS + this.#stallSecs + ongoing, LIVE_EDGE_MAX_SLACK_SECS)
	}

	/** A live pause longer than a moment makes the stream stale until a seek back to the edge. */
	public liveStale(): boolean {
		return this.#stale
	}

	/**
	 * Forgets the stall time: a seek or "Go live" puts playback back at a known distance. Only a seek
	 * to the live edge (`toEdge`) also clears a stale pause.
	 */
	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public resetStalls(toEdge: boolean) {
		if (toEdge) {
			this.#stale = false
		}

		this.#stallSecs = 0
		this.#stallStart = this.#stallStart === null ? null : performance.now()
		this.#watchColdStartStall()
	}

	/**
	 * Reloads the video over `protocol` where the viewer is. Live positions are relative to the edge
	 * (a negative start time), which means the same on the other protocol's window.
	 */
	// oxlint-disable-next-line typescript/explicit-module-boundary-types, typescript/promise-function-async
	public switchProtocol(protocol: Protocol) {
		this.#sabrEnforcementRecoveryAttempted = false
		this.#sabrRecoveryAttempted = false
		this.#sabrProbeAttempted = false

		return this.#reload(protocol)
	}

	/**
	 * A fresh playback over `protocol`, where the viewer is; the quality choice and a pause stay.
	 * `paused` is the viewer's choice when the video is unloaded (it always reads as paused then).
	 */
	// oxlint-disable-next-line typescript/promise-function-async
	#reload(protocol: Protocol, paused = this.#video.paused, cause?: PlaybackReload['cause']) {
		this.#diagnostics?.record('recovery', { action: 'reload' })
		const resume = this.#unreached()

		if (resume !== null) {
			return this.#load(this.#videoId, resume.start, protocol, {
				paused: paused && resume.paused,
				cause,
			})
		}

		const { currentTime } = this.#video
		const behind = currentTime - this.seekRange().end
		// oxlint-disable-next-line eslint/no-nested-ternary
		const start = this.#isLive ? (behind < -this.liveEdgeSlack() ? behind : undefined) : currentTime

		return this.#load(this.#videoId, start, protocol, { paused, cause })
	}

	/**
	 * What the last load resumes, while the element doesn't show it yet, so a reload that replaces the
	 * load keeps the viewer's place: an unloaded element reads as paused at 0, and until another video
	 * is resolved it still plays the one before. Once the new stream has metadata it still reads as
	 * paused until the load starts it.
	 */
	#unreached(): Resume | null {
		return this.#resumePending ||
			this.#video.readyState === HAVE_NOTHING ||
			this.#playback?.videoId !== this.#videoId
			? this.#resume
			: null
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types, typescript/promise-function-async
	public load(videoId: string, startTime?: number, protocol?: Protocol) {
		this.#resume = { start: startTime, paused: false }

		return this.#load(videoId, startTime, protocol)
	}

	#resetLoadState(switching: PlaybackReload | undefined) {
		this.#clearNetworkRecovery()
		// The retry delays can outlast the expiry cooldown. Keep their budget across expiry reloads
		// so persistent 403s cannot start another round of automatic retries every minute.
		this.#resetStreamingRetry(switching?.cause !== 'url-expiry')

		if (switching?.cause !== 'url-expiry') {
			this.#resetUrlExpiryRetry()
		}

		this.#sabrProbeReloading = switching?.cause === 'sabr-probe'
		this.#sabrProbeAbort?.abort()
		this.#airplayRequested = false
		clearTimeout(this.#airplayReturnTimer)
		clearTimeout(this.#liveRecoveryTimer)
		this.#liveRecoveryTimer = undefined
		clearTimeout(this.#liveRefreshTimer)
		clearTimeout(this.#sabrStallTimer)

		/* `#playback` stays until `#unloadVideo`: the old stream still requests media, and its
		 * requests must stay proxied while the replacement is fetched. */
		if (!switching) {
			this.#resetVideoRecovery()
		}

		this.#resetQualityState(switching !== undefined)
		this.#lastQualityDiagnostics = null
		this.#startup = !switching
		// A protocol switch reloads the same video, so what it played still counts.
		this.#updatePlayingClock()
		this.#playingClock = switching ? this.#playingClock : STOPPED_CLOCK
		this.#stallSecs = 0
		// Keep the old session's stall deadline while a probe-triggered replacement is fetched.
		this.#stallStart = this.#sabrProbeReloading ? this.#stallStart : null
		this.#lastStallAt = performance.now()
		this.#pausedAt = null
		this.#stale = false
		this.#manifestFailedAt = null
		this.#bufferCapped = false
		this.#setStatus('loading')
		this.#watchColdStartStall()
	}

	/** Budgets that last for one video: same-video reloads keep them, so fallbacks can't ping-pong. */
	#resetVideoRecovery() {
		this.#forbiddenSabrSwitchAttempted = false
		this.#sabrEnforcementRecoveryAttempted = false
		this.#manualQuality = null
		this.#sabrRecoveryAttempted = false
		this.#sabrProbeAttempted = false
	}

	/** A switch to another protocol keeps what the viewer chose and what decoding showed of this video. */
	#resetQualityState(switching: boolean) {
		if (!switching) {
			this.#decodeCeiling = Infinity
			this.#decodeProbe = null
			this.#loadToken = loadToken()
		}

		this.#decodeLimits = readDecodeLimits()
		this.#smoothRun = null
		this.#reselectManual = false
		this.#appliedRestrictions = ''
		clearInterval(this.#frameCheck)
		this.#frameSample = null
		this.#framesBehind = 0
		this.#qualityRecoveryAttempted = false
	}

	#startDiagnostics(videoId: string, protocol: Protocol | undefined) {
		this.#diagnostics?.dispose()
		this.#diagnostics = null

		if (this.#diagnosticsListener) {
			try {
				this.#diagnostics = new PlaybackDiagnostics(this.#video, videoId, {
					protocol: protocol ?? 'sabr',
					listener: this.#diagnosticsListener,
				})
			} catch {
				this.#diagnostics = null
			}
		}
	}

	#attachDiagnostics(player: shaka.Player, playback: Playback) {
		this.#diagnostics?.setProtocol(playback.protocol)
		this.#diagnostics?.attach(player)
	}

	/**
	 * The playback of a load, from the backend. A `PlayerError` carries what to show; any other
	 * failure of the lookup is worth another attempt.
	 */
	async #resolve(
		videoId: string,
		protocol: Protocol | undefined,
		{
			switching,
			isStale,
			signal,
		}: { switching: PlaybackReload | undefined; isStale: () => boolean; signal: AbortSignal },
	): Promise<Playback | null> {
		if (isStale()) {
			return null
		}

		const access = this.#backend.access()

		if (access !== null) {
			const accessReady = await this.#ensureAccess()

			if (isStale()) {
				return null
			}

			playerInvariant(!this.#accessLost, SESSION_EXPIRED)
			// Sending expired access after a transient failure would mask it as a refusal.
			playerInvariant(accessReady || access.expiresAt > Date.now(), LOAD_FAILED)
		}

		try {
			const playback = await this.#backend.playback(videoId, protocol, {
				reload: switching !== undefined,
				signal,
			})

			/* The SABR switch got the server's direct fallback: keep the old stream playing and retry SABR
			 * quietly while attempts remain; the final attempt accepts fresh direct playback. */
			if (
				switching?.cause === 'url-expiry' &&
				protocol === 'sabr' &&
				this.#playback?.protocol !== 'sabr' &&
				playback.protocol !== 'sabr' &&
				this.#urlExpiryRetryAttempts < URL_EXPIRY_RETRY_DELAYS_MS.length &&
				!isStale()
			) {
				this.#scheduleUrlExpiryRetry(this.#loadId, protocol)

				return null
			}

			return playback
		} catch (error) {
			if (error instanceof PlayerError) {
				throw error
			}

			// Retry only the lookup, while the old stream is still installed.
			if (switching?.cause === 'url-expiry' && !isStale()) {
				this.#scheduleUrlExpiryRetry(this.#loadId, protocol)
			}

			throw new PlayerError(LOAD_FAILED, { cause: error })
		}
	}

	#isCurrentLoad(loadId: number): boolean {
		return !this.#disposed && loadId === this.#loadId
	}

	#pausedBeforeUnload(switching: PlaybackReload | undefined): boolean {
		// The old stream can still be paused or resumed while an expiry reload resolves.
		return switching?.cause === 'url-expiry' && this.#unreached() === null
			? this.#video.paused
			: (switching?.paused ?? false)
	}

	/**
	 * `switching`: the same video over another protocol, so the viewer's quality choice stays and a
	 * viewer who was paused stays paused. Resolves false when the load failed after the old stream
	 * was unloaded: nothing plays or retries then, so a live recovery schedules another attempt.
	 */
	// oxlint-disable-next-line eslint/max-params, eslint/max-statements
	async #load(
		videoId: string,
		startTime: number | undefined,
		protocol: Protocol | undefined,
		switching?: PlaybackReload,
	): Promise<boolean> {
		// oxlint-disable-next-line eslint/no-plusplus
		const loadId = ++this.#loadId
		const isStale = () => !this.#isCurrentLoad(loadId)
		this.#loadAbort?.abort()
		this.#loadAbort = new AbortController()
		const { signal } = this.#loadAbort
		let unloaded = false
		this.#loadingId = loadId
		this.#videoId = videoId
		this.#startDiagnostics(videoId, protocol)
		this.#resetLoadState(switching)

		try {
			const player = await this.#ensurePlayer()
			/* The outgoing video's estimate is saved against its own seed before the new one replaces
			 * Shaka's default: unsaved, Shaka would go on to report that seed as if measured. */
			this.#finishBandwidth()
			const seed = startupBandwidth(false)
			player.configure('abr', {
				...DEFAULT_ABR_CONFIG,
				defaultBandwidthEstimate: seed,
				restrictions: this.#restrictions(this.#startup, []),
			})
			this.#appliedRestrictions = ''

			if (this.#manualQuality) {
				this.#applyQualityMode(false)
			}

			const playback = await this.#resolve(videoId, protocol, { switching, isStale, signal })

			if (isStale() || playback === null) {
				return true
			}

			this.#resetUrlExpiryRetry()
			this.#attachDiagnostics(player, playback)

			if (this.#canAirplay(playback)) {
				await this.#loadOnReceiver(playback, startTime, switching)

				return true
			}

			if (this.#airplay) {
				this.#airplay = false
				this.#video.removeAttribute('src')
			}

			const paused = this.#pausedBeforeUnload(switching)
			this.#resume = { start: startTime, paused }
			this.#resumePending = true
			await this.#unloadVideo(switching)
			unloaded = true
			this.#bandwidthSeed = seed
			this.#reselectManual = this.#manualQuality !== null
			await this.#loadPlayback(player, playback, startTime, isStale, !paused)

			if (isStale()) {
				return true
			}

			// The stream now plays, or stays paused, as `#resume` said; the element tells the truth again.
			this.#resumePending = false

			// Reported once the load worked, so a failed switch leaves the UI on the protocol in use.
			this.#events.onProtocol?.(playback.protocol, playback.sources)

			this.#startSavingPosition()

			if (!this.#isLive) {
				this.#startTuningBuffer(player)
				this.#startSavingBandwidth()
			}

			this.#events.onLive?.(this.#isLive)

			if (this.#isLive) {
				this.#setupLiveEdgeMonitor()
				// Only now: a load that failed must not start the stream by itself hours later.
				this.#scheduleLiveRefresh(playback)
			}

			this.#setStatus('ready')

			// A wireless event during Shaka's load waits for this video's playback to be installed.
			await this.#enterRequestedAirplay(startTime)

			return true
		} catch (error) {
			if (isStale()) {
				return true
			}

			// The active load has failed; recovery can now replace it instead of ignoring its rejection.
			this.#loadingId = null

			if (error instanceof shaka.util.Error && this.#recoverSabr(error)) {
				return true
			}

			invariant.error('[player]', error)
			this.#setStatus('error')
			this.#events.onError?.(this.#failureMessage(error))

			return !unloaded
		} finally {
			if (!isStale()) {
				this.#settleLoad(unloaded)
			}
		}
	}

	/** What the current load leaves behind, however it ended. */
	#settleLoad(unloaded: boolean) {
		this.#loadingId = null

		// The element still shows the stream before, so it reads true again.
		if (!unloaded) {
			this.#resumePending = false
		}

		this.#startFrameChecks()
		this.#sabrProbeReloading = false
		this.#airplayRequested = false
		this.#watchColdStartStall()
		// 'playing' may have fired during the load, which counts no playing time.
		this.#updatePlayingClock()
		this.#applyQueuedQuality()
	}

	#applyQueuedQuality() {
		const queued = this.#queuedQuality

		if (queued === null) {
			return
		}

		this.#queuedQuality = null
		const { quality } = queued

		// The pick came from the tracks before the load; Auto stands in when the new ones lack it.
		const available =
			quality === null || this.#qualityLevels.some((level) => sameQuality(level, quality))

		this.selectQuality(available ? quality : null)
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public async dispose() {
		if (this.#disposed) {
			return
		}

		this.#disposed = true
		this.#loadAbort?.abort()
		this.#resetStreamingRetry()
		this.#resetUrlExpiryRetry()
		this.#diagnostics?.dispose()
		this.#diagnostics = null
		clearTimeout(this.#accessTimer)
		clearTimeout(this.#airplayReturnTimer)
		clearTimeout(this.#liveRecoveryTimer)
		clearTimeout(this.#liveRefreshTimer)
		clearTimeout(this.#sabrStallTimer)
		this.#sabrProbeAbort?.abort()
		// oxlint-disable-next-line eslint/no-plusplus
		this.#loadId++

		this.#savePosition()

		this.#listeners.abort()

		if (this.#airplay) {
			this.#video.removeAttribute('src')
			// Without it the element plays on, into the next video's load.
			this.#video.load()
		}

		await this.#unloadVideo()
		// A player still attaching would take the element from the next engine; attached, it can be destroyed.
		await this.#attaching?.catch(() => null)
		await this.#player?.destroy()
		this.#player = null
		this.#abr = null
	}

	#setStatus(status: PlaybackStatus) {
		if (!this.#disposed) {
			this.#events.onStatus?.(status)
		}
	}

	#cancelStreamingRetry() {
		clearTimeout(this.#streamingRetryTimer)
		this.#streamingRetryTimer = undefined
	}

	#resetStreamingRetry(resetAttempts = true) {
		this.#cancelStreamingRetry()

		if (resetAttempts) {
			this.#streamingRetryAttempts = 0
		}

		this.#streamingRetryPending = false
	}

	#retryStreaming() {
		if (this.#disposed || this.#video.paused || !this.#streamingRetryPending) {
			return
		}

		this.#cancelStreamingRetry()
		this.#streamingRetryPending = false

		if (this.#accessDue()) {
			this.#retryWithAccess().catch((error) => {
				invariant.warn('[player]', 'streaming retry failed', error)
			})

			return
		}

		this.#retryPlayer()
	}

	async #retryWithAccess() {
		const loadId = this.#loadId
		await this.#ensureAccess()

		if (!this.#isCurrentLoad(loadId)) {
			return
		}

		if (this.#accessLost) {
			this.#setStatus('error')
			this.#events.onError?.(SESSION_EXPIRED)

			return
		}

		if (this.#video.paused) {
			this.#streamingRetryPending = true
		} else {
			this.#retryPlayer()
		}
	}

	#retryPlayer() {
		this.#diagnostics?.record('recovery', { action: 'retryStreaming' })
		this.#player?.retryStreaming(0)
	}

	#scheduleStreamingRetry(delayMs?: number) {
		if (this.#disposed) {
			return
		}

		this.#streamingRetryPending = true

		if (
			this.#video.paused ||
			this.#streamingRetryTimer !== undefined ||
			(delayMs === undefined && this.#streamingRetryAttempts >= STREAMING_RETRY_DELAYS_MS.length)
		) {
			return
		}

		const delay = delayMs ?? STREAMING_RETRY_DELAYS_MS[this.#streamingRetryAttempts]
		this.#streamingRetryTimer = setTimeout(() => {
			this.#streamingRetryTimer = undefined

			if (this.#disposed || this.#video.paused) {
				return
			}

			if (delayMs === undefined) {
				this.#streamingRetryAttempts += 1
			}

			this.#retryStreaming()
		}, delay)
	}

	#watchPlaybackIntent() {
		const video = this.#video
		const { signal } = this.#listeners
		video.addEventListener(
			'pause',
			() => {
				// Unloading fires no event, so this is the viewer's.
				if (this.#resume !== null) {
					this.#resume.paused = true
				}

				this.#cancelStreamingRetry()
				this.#savePosition()
				this.#pausedAt = performance.now()
				clearTimeout(this.#sabrStallTimer)
				this.#updatePlayingClock()
			},
			{ signal },
		)
		// A live stream paused for more than a moment is stale on resume, whatever the buffer says.
		video.addEventListener(
			'play',
			() => {
				if (this.#refreshExpiredUrls()) {
					return
				}

				this.#retryStreaming()

				if (this.#pausedAt !== null && performance.now() - this.#pausedAt > STALE_PAUSE_MS) {
					this.#stale = this.#isLive
				}

				this.#pausedAt = null

				if (this.#playback?.mode === 'sabr' && !this.#playback.poTokenMinted) {
					this.#stallStart = null
					this.#trackStall(this.#player?.isBuffering() ?? false)
				}
			},
			{ signal },
		)

		video.addEventListener(
			'seeking',
			() => {
				// A seek during a stall plays as soon as the new position has media.
				this.#applyRebufferingGoal()
				this.#retryStreaming()
				this.#updatePlayingClock()
			},
			{ signal },
		)
		// A seek within the buffer fires no 'playing', so playing time resumes here.
		video.addEventListener(
			'seeked',
			() => {
				this.#updatePlayingClock()
			},
			{ signal },
		)
	}

	//#region Shaka setup
	// oxlint-disable-next-line eslint/max-lines-per-function
	async #ensurePlayer(): Promise<shaka.Player> {
		if (this.#player) {
			return this.#player
		}

		shaka.polyfill.installAll()
		respectDisabledRemotePlayback()
		playerInvariant(shaka.Player.isBrowserSupported(), 'This browser is not supported')

		const video = this.#video
		const player = new shaka.Player()
		// Quota and network events precede failureCallback; defer them so handled errors stay silent.
		const reportedErrors = new WeakSet<shaka.util.Error>()

		player.configure({
			/* YouTube's original audio is the DASH `main` role. A language preference can't tell it from a
			 * descriptive or dubbed track in the same language; without `main`, Shaka takes the primary one. */
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			preferredAudio: [{ role: 'main' } as shaka.extern.AudioPreference],
			/*
			 * Per size, frame rate and HDR Shaka keeps the codec of the lowest-bandwidth stream, often
			 * AV1 on YouTube. Without AV1 hardware (an M1 Mac, 2026-11-14) 4K60 AV1 dropped a third of
			 * its frames where VP9 kept up; MediaCapabilities knows, so prefer what it calls smooth and
			 * efficient. Shaka applies this first, by frame width alone.
			 */
			preferredDecodingAttributes: ['smooth', 'powerEfficient'],
			/*
			 * The page draws the captions from the transcript route (captions.ts), so the engine shows no
			 * text. Shaka's default displayer would add a `<track>` to the video for every caption track of
			 * the manifest, which iPhone's native fullscreen then lists next to the page's own. The factory
			 * takes the player as Shaka's default does: Shaka compares their arity and warns whenever it
			 * merges the config when they differ.
			 */
			textDisplayFactory: (_player: shaka.Player) => new shaka.text.StubTextDisplayer(),
			mediaSource: { transmuxWorkerUrl: workerUrl },
			abr: DEFAULT_ABR_CONFIG,
			/*
			 * Set once: Shaka replaces the manager when the factory changes, and this player serves
			 * every later load. Whether a load is live is read at each switch, so live never clears.
			 */
			abrFactory: () => {
				this.#abr = new UpgradeSpliceAbrManager(new shaka.abr.SimpleAbrManager(), {
					activeVideo: () => player.getVariantTracks().find((track) => track.active) ?? null,
					isLive: () => player.isLive(),
					bufferedAhead: () => secondsBufferedAhead(video),
					playhead: () => video.currentTime,
					media: video,
				})

				return this.#abr
			},
			streaming: {
				failureCallback: (error: shaka.util.Error) => {
					if (
						this.#disposed ||
						this.#recoverSabr(error, reportedErrors) ||
						this.#recoverAccess(error, reportedErrors)
					) {
						return
					}

					if (error.code === QUOTA_EXCEEDED_ERROR) {
						this.#bufferCapped = true
						this.#applyRebufferingGoal()

						if (this.#bufferAhead > BASE_BUFFER.ahead) {
							// The raised goal overfilled the browser's buffer: drop to the base size now and retry,
							// which is handled, not an error to show.
							reportedErrors.add(error)
							this.#bufferAhead = BASE_BUFFER.ahead
							player.configure({
								streaming: { bufferingGoal: BASE_BUFFER.ahead, bufferBehind: BASE_BUFFER.behind },
							})
							this.#diagnostics?.record('recovery', { action: 'retryStreaming' })
							player.retryStreaming(5)

							return
						}
					}

					if (secondsBufferedAhead(video) >= SILENT_RETRY_BUFFER_SECS) {
						reportedErrors.add(error)
						this.#scheduleStreamingRetry(5000)

						return
					}

					if (!reportedErrors.has(error)) {
						reportedErrors.add(error)
						invariant.error(
							'[player]',
							'streaming failure',
							error.code,
							// oxlint-disable-next-line typescript/no-unsafe-call, typescript/no-unsafe-member-access
							JSON.stringify(error.data?.slice(1) ?? []).slice(0, 300),
							error.message,
						)
						this.#markNetworkRecovery(error)
						this.#setStatus('error')
						this.#events.onError?.(this.#failureMessage(error))
					}

					this.#scheduleStreamingRetry()
				},
				bufferingGoal: BASE_BUFFER.ahead,
				rebufferingGoal: FAST_GOAL_SECS,
				bufferBehind: BASE_BUFFER.behind,
				/*
				 * ManagedMediaSource resumes fetching with about 10 s buffered, so a hung request has to be
				 * retried well inside that, not after the 30 s total timeout.
				 */
				retryParameters: {
					maxAttempts: 8,
					fuzzFactor: 0.5,
					timeout: 30 * 1000,
					connectionTimeout: 5 * 1000,
					stallTimeout: 5 * 1000,
				},
			},
		})

		const { signal } = this.#listeners
		window.addEventListener(
			'pagehide',
			() => {
				this.#savePosition()
				// A full navigation or a closed tab never disposes the player.
				this.#saveBandwidth()
			},
			{ signal },
		)
		video.addEventListener(
			'error',
			() => {
				if (!IS_WEBKIT) {
					return
				}

				const { error } = video

				if (!error || error.code === MediaError.MEDIA_ERR_ABORTED) {
					return
				}

				const { code, message } = error
				invariant.error('[player]', 'video error', code, message)
				this.#setStatus('error')
				this.#events.onError?.(`Playback failed (media error ${code})`)
			},
			{ signal },
		)

		if (IS_WEBKIT) {
			video.addEventListener(
				AIRPLAY_TARGET_EVENT,
				() => {
					this.#diagnostics?.record('airplay-target', remotePlaybackFields(video))
					clearTimeout(this.#airplayReturnTimer)
					this.#airplayRequested = isWirelessTarget(video)

					if (this.#airplayRequested) {
						if (this.#loadingId !== null) {
							return
						}

						// oxlint-disable-next-line eslint/no-void
						void this.#enterAirplay()
					} else {
						const loadId = this.#loadId
						this.#airplayReturnTimer = setTimeout(() => {
							if (this.#disposed || loadId !== this.#loadId) {
								return
							}

							// oxlint-disable-next-line eslint/no-void
							void this.#exitAirplay()
						}, AIRPLAY_RETURN_DELAY_MS)
					}
				},
				{ signal },
			)
		}

		video.addEventListener(
			'playing',
			() => {
				this.#resetStreamingRetry()
				// Streaming retries got through first; another fatal network error arms recovery again.
				this.#clearNetworkRecovery()

				if (!this.#qualityRecoveryAttempted) {
					this.#qualityRecoveryAttempted = true

					if (
						this.qualityLevels().length === 0 &&
						this.#player?.getVariantTracks().some(({ height }) => (height ?? 0) > 0) === true
					) {
						this.#refreshQualityLevels('playing')
						this.#publishTracks()
					}
				}

				this.#startup = false
				this.#applyQualityMode(false)
				this.#updatePlayingClock()
			},
			{
				signal,
			},
		)
		// Shaka stalls playback with playbackRate = 0 while buffering; that is not the chosen speed.
		video.addEventListener(
			'ratechange',
			() => {
				// The time played so far counts at the old rate.
				this.#updatePlayingClock()

				if (video.playbackRate > 0) {
					this.#events.onPlaybackRate?.(video.playbackRate)
				}
			},
			{ signal },
		)
		this.#watchPlaybackIntent()

		player.addEventListener('buffering', (event: Event) => {
			const buffering =
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
				player.isBuffering() || (event as shaka.util.FakeEvent & { buffering?: boolean }).buffering

			if (buffering === true) {
				this.#applyRebufferingGoal()
			}

			this.#trackStall(buffering === true)
			this.#updatePlayingClock()
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			this.#setStatus(buffering ? 'buffering' : 'ready')
		})
		player.getNetworkingEngine()?.addEventListener('retry', (event: Event) => {
			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
			const { error } = event as Event & { error?: shaka.util.Error }

			if (error && this.#mediaRefused(error)) {
				event.preventDefault()

				/* YouTube refuses every variant alike, so don't try them in turn; the next load resets this.
				 * An index request can fail before Shaka picks a variant, when configure() breaks the load
				 * (see `#refreshQualityLevels`). */
				if (player.getVariantTracks().some(({ active }) => active)) {
					player.configure('streaming.maxDisabledTime', 0)
				}
			}
		})
		player.addEventListener('error', (event: Event) => {
			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
			const error = (event as Event & { detail?: shaka.util.Error }).detail

			if (!error) {
				return
			}

			if (this.#recoverSabr(error, reportedErrors) || this.#recoverAccess(error, reportedErrors)) {
				return
			}

			/*
			 * A live manifest 403 means its signature is expired or invalid; retrying it cannot help.
			 * Other manifest failures get half a minute to rule out a transient outage. Live segments
			 * still failing after Shaka's retries also need fresh URLs (seen 2026-10-11).
			 */
			if (this.#isLive && this.#urlsDead(error)) {
				reportedErrors.add(error)
				this.#recoverLive(error)

				return
			}

			/*
			 * Shaka plays on after a recoverable error (a failed live manifest refresh, a variant disabled
			 * after a segment failure). A stream that really stops still reaches failureCallback.
			 */
			if (error.severity === shaka.util.Error.Severity.RECOVERABLE) {
				invariant.warn('[player]', 'recoverable shaka error', error.code, error.message)

				return
			}

			const loadId = this.#loadId

			const reportError = () => {
				// A deferred report can land after dispose() or a new load (the player is reused).
				if (this.#disposed || loadId !== this.#loadId || reportedErrors.has(error)) {
					return
				}

				reportedErrors.add(error)
				invariant.error(
					'[player]',
					'shaka error',
					error.code,
					// oxlint-disable-next-line typescript/no-unsafe-call, typescript/no-unsafe-member-access
					JSON.stringify(error.data?.slice(1) ?? []).slice(0, 300),
					error.message,
				)
				this.#markNetworkRecovery(error)
				this.#setStatus('error')
				this.#events.onError?.(this.#failureMessage(error))
			}

			if (
				error.code === QUOTA_EXCEEDED_ERROR ||
				error.category === shaka.util.Error.Category.NETWORK
			) {
				setTimeout(reportError, 0)
			} else {
				reportError()
			}
		})

		for (const trigger of ['streaming', 'trackschanged', 'variantchanged', 'adaptation'] as const) {
			player.addEventListener(trigger, () => {
				this.#refreshQualityLevels(trigger)
				this.#publishTracks()
			})
		}

		this.#watchQuality(player, signal)
		this.#observeRemote(video, signal)

		player.addEventListener('audiotrackchanged', () => {
			this.#publishTracks()
		})

		if (IS_IPHONE_MSE) {
			video.disableRemotePlayback = true
		}

		await this.#attach(player)

		return player
	}

	/** Gives `player` the element; `dispose()` waits for an attach still in flight. */
	async #attach(player: shaka.Player) {
		this.#attaching = player.attach(this.#video)
		await this.#attaching

		this.#player = player
	}

	#watchQuality(player: shaka.Player, signal: AbortSignal) {
		/* Moving between Wi-Fi and cellular swaps the preference that caps Auto, and holds back
		 * bandwidth saves while the estimate still describes the old network. */
		networkConnection()?.addEventListener(
			'change',
			() => {
				this.#connectionChangedAt = Date.now()
				this.#applyQualityMode(this.#startup)
			},
			{ signal },
		)

		/* A frame window with a seek, a speed change (Shaka's stall sets the rate to 0), a hidden
		 * page or a move between inline, picture-in-picture and fullscreen in it says nothing about
		 * decoding: the next check starts a new window. */
		const discardFrames = () => {
			this.#frameSample = null
		}

		for (const type of [
			'seeking',
			'ratechange',
			'enterpictureinpicture',
			'leavepictureinpicture',
			'webkitpresentationmodechanged',
		]) {
			this.#video.addEventListener(type, discardFrames, { signal })
		}

		for (const type of ['visibilitychange', 'fullscreenchange', 'webkitfullscreenchange']) {
			document.addEventListener(type, discardFrames, { signal })
		}

		signal.addEventListener('abort', () => {
			clearInterval(this.#frameCheck)
		})
	}

	#observeRemote(video: HTMLVideoElement, signal: AbortSignal) {
		if ('remote' in video) {
			for (const event of ['connecting', 'connect', 'disconnect']) {
				video.remote.addEventListener(
					event,
					() => {
						this.#diagnostics?.record('remote-state', {
							remoteState: video.remote.state,
							...remotePlaybackFields(video),
						})
					},
					{ signal },
				)
			}

			video.remote.addEventListener(
				'disconnect',
				() => {
					this.#refreshQualityLevels('remote')
					this.#publishTracks()
				},
				{ signal },
			)
		}
	}

	/**
	 * Sets how much a buffering state that starts now waits for (see `rebufferingGoal`). Called when it
	 * starts, and on a seek, so the goal is in place before Shaka's next 250 ms check of the buffer.
	 * Not during a load: Shaka reports buffering before it has chosen a variant, and `configure()`
	 * then enables ABR without one. A load sets its own goal.
	 */
	#applyRebufferingGoal() {
		const player = this.#player

		if (!player || this.#loadingId !== null) {
			return
		}

		const goal = rebufferingGoal({
			liveGoal: this.#liveRebufferingGoal,
			started: !this.#startup,
			// A manual pick also counts: Shaka flushes its cleared buffer with a tiny seek.
			seeking: this.#video.seeking,
			bufferLimited: this.#bufferCapped,
		})

		if (goal !== this.#rebufferingGoal) {
			this.#rebufferingGoal = goal
			player.configure('streaming.rebufferingGoal', goal)
		}
	}

	/**
	 * Adds up time spent stalled. Startup counts; a stall that begins while seeking or paused is the
	 * viewer's doing, not the network's.
	 */
	#trackStall(buffering: boolean) {
		if (buffering) {
			const { seeking, paused } = this.#video

			if (this.#stallStart === null && (this.#startup || (!seeking && !paused))) {
				this.#stallStart = performance.now()
				this.#diagnostics?.stall(true)

				if (!this.#startup) {
					this.#lastStallAt = this.#stallStart
				}
			}
		} else if (this.#stallStart !== null) {
			this.#diagnostics?.stall(false)
			this.#stallSecs += (performance.now() - this.#stallStart) / 1000
			this.#stallStart = null
		}

		this.#watchColdStartStall()
	}

	#watchColdStartStall() {
		clearTimeout(this.#sabrStallTimer)
		const playback = this.#playback

		if (
			this.#disposed ||
			(this.#loadingId !== null && !this.#sabrProbeReloading) ||
			playback?.mode !== 'sabr' ||
			playback.videoId !== this.#videoId ||
			playback.poTokenMinted ||
			this.#sabrRecoveryAttempted ||
			this.#video.paused ||
			this.#stallStart === null
		) {
			return
		}

		const loadId = this.#loadId
		const remaining = SABR_COLD_START_STALL_MS - (performance.now() - this.#stallStart)
		this.#sabrStallTimer = setTimeout(
			() => {
				if (
					this.#disposed ||
					loadId !== this.#loadId ||
					this.#video.paused ||
					playback.poTokenMinted
				) {
					return
				}

				this.#sabrRecoveryAttempted = true
				invariant.warn('[player]', 'SABR cold-start stream stalled; server attestation unavailable')

				if (playback.sources.includes('dash')) {
					// oxlint-disable-next-line eslint/no-void -- Recovery uses the normal reload path, which reports failures.
					void this.#reload('dash', false)
				} else {
					this.#setStatus('error')
					this.#events.onError?.(SABR_ATTESTATION_ERROR)
				}
			},
			Math.max(0, remaining),
		)
	}

	#resetLiveLatency() {
		this.#latencyObserver?.disconnect()
		this.#latencyObserver = null
		this.#liveLatencies = []
		this.#liveVp9Held = false
	}

	async #unloadVideo(switching?: PlaybackReload) {
		this.#clearNetworkRecovery()
		this.#resetLiveLatency()
		this.#resetStreamingRetry(switching?.cause !== 'url-expiry')
		this.#sabrProbeReloading = false
		this.#sabrProbeAbort?.abort()
		clearTimeout(this.#sabrStallTimer)
		this.#stallStart = null
		this.#pendingTrack = null
		const player = this.#player

		this.#finishBandwidth()

		if (player) {
			await player.unload().catch((error) => {
				if (!this.#disposed) {
					throw error
				}

				// Disposal goes on: the timers below and the Shaka player must not outlive the engine.
				invariant.warn('[player]', 'unload on dispose failed', error)
			})
			const networking = player.getNetworkingEngine()
			networking?.clearAllRequestFilters()
			networking?.clearAllResponseFilters()
		}

		this.#sabr?.dispose()
		this.#sabr = null

		this.#cleanupLiveMonitor?.()
		this.#cleanupLiveMonitor = null

		if (this.#savePositionTimer) {
			clearInterval(this.#savePositionTimer)
		}

		this.#savePositionTimer = null

		if (this.#bufferTimer) {
			clearInterval(this.#bufferTimer)
		}

		this.#bufferTimer = null

		if (this.#bandwidthTimer) {
			clearInterval(this.#bandwidthTimer)
		}

		this.#bandwidthTimer = null

		this.#playback = null
	}

	/**
	 * VOD only (live can't buffer past the edge). The buffer ahead holds 10 s for the first 15 s
	 * played, then grows by the seconds played, up to 120 s; on a stable connection it then grows to
	 * as much as fits the memory budget (at most 600 s), and a stall, a quota error or a constrained
	 * connection takes it back (`bufferAheadGoal`). The behind buffer shrinks to 60 s while raised, so
	 * ahead plus behind stays near the budget. Checked every 10 s, so the growth costs one
	 * `configure()` per check until 120 s.
	 */
	#startTuningBuffer(player: shaka.Player) {
		if (USES_MANAGED_MEDIA_SOURCE) {
			this.#bufferAhead = BASE_BUFFER.ahead

			return
		}

		// What the load configured.
		this.#bufferAhead = grownBufferAhead(this.#playingClock.playedMs / 1000)

		this.#bufferTimer = setInterval(() => {
			if (this.#loadingId !== null) {
				return
			}

			const ahead = this.#bufferAheadGoal(player)

			if (ahead === this.#bufferAhead) {
				return
			}

			this.#bufferAhead = ahead
			player.configure({
				streaming: {
					bufferingGoal: ahead,
					bufferBehind: ahead > BASE_BUFFER.ahead ? RAISED_BUFFER_BEHIND_SECS : BASE_BUFFER.behind,
				},
			})
		}, BUFFER_CHECK_MS)
	}

	/**
	 * The VOD goal now. Held at 120 s while the hidden cap applies (`hiddenCapApplies`), and raised
	 * again once it lifts.
	 */
	#bufferAheadGoal(player: shaka.Player): number {
		const { estimatedBandwidth, streamBandwidth } = player.getStats()
		this.#updatePlayingClock()

		return bufferAheadGoal({
			playingSecs: this.#playingClock.playedMs / 1000,
			hiddenCapped: hiddenCapApplies({
				manual: this.#manualQuality !== null,
				preference: this.#preference(),
				viewing: this.#viewing(),
			}),
			bufferLimited: this.#bufferCapped,
			constrained: isConstrainedConnection(),
			msSinceStall: performance.now() - this.#lastStallAt,
			estimatedBandwidth,
			streamBandwidth,
		})
	}

	/**
	 * Counts playing time for the buffer goal: from the startup cap's lift (the first 'playing'), and
	 * only while the video plays, not while paused, stalled, seeking or loading.
	 */
	#updatePlayingClock() {
		const video = this.#video

		const playing =
			!this.#startup &&
			this.#loadingId === null &&
			!video.paused &&
			!video.seeking &&
			this.#player?.isBuffering() === false

		// Shaka sets the rate to 0 while it buffers; that time isn't counted anyway.
		const rate = video.playbackRate > 0 ? video.playbackRate : 1
		this.#playingClock = updatePlayingClock(this.#playingClock, {
			playing,
			now: performance.now(),
			rate,
		})
	}

	#savePosition() {
		if (this.#position.local && !this.#isLive && this.#videoId && this.#video.currentTime > 0) {
			savePlaybackPosition(this.#videoId, this.#video.currentTime)
		}
	}

	#startSavingPosition() {
		if (!this.#position.local || this.#isLive) {
			return
		}

		this.#savePositionTimer = setInterval(() => {
			if (
				!this.#video.paused &&
				!this.#video.ended &&
				this.#video.readyState >= 3 &&
				this.#video.playbackRate > 0 &&
				// oxlint-disable-next-line typescript/strict-boolean-expressions
				!this.#player?.isBuffering()
			) {
				this.#savePosition()
			}
		}, SAVE_POSITION_INTERVAL_MS)
	}
	//#endregion

	//#region Live edge
	/**
	 * When the viewer is behind the live edge with playback rate > 1 and then catches up,
	 * automatically resets the rate to 1.
	 */
	#setupLiveEdgeMonitor() {
		this.#cleanupLiveMonitor?.()
		const video = this.#video
		// oxlint-disable-next-line typescript/no-non-null-assertion
		const player = this.#player!
		let wasBehindFast = false

		const onTimeUpdate = () => {
			const seekEnd = player.seekRange().end
			const atEdge = seekEnd > 0 && video.currentTime >= seekEnd - this.liveEdgeSlack()

			if (!atEdge && video.playbackRate > 1) {
				wasBehindFast = true
			}

			if (atEdge && wasBehindFast) {
				video.playbackRate = 1
				wasBehindFast = false
			}
		}

		video.addEventListener('timeupdate', onTimeUpdate)
		this.#cleanupLiveMonitor = () => {
			video.removeEventListener('timeupdate', onTimeUpdate)
		}
	}

	/** Whether a failed request shows the playback's URLs to be dead (see the error listener). */
	#urlsDead(error: shaka.util.Error): boolean {
		const url = failedRequestUrl(error)
		const kind = url && this.#backend.requestKind(url)

		if (kind === 'media') {
			return true
		}

		if (kind !== 'manifest') {
			return false
		}

		if (httpStatus(error) === 403) {
			return true
		}

		// A single failed refresh is retried by Shaka; a dead manifest fails every one.
		const now = performance.now()
		this.#manifestFailedAt ??= now

		return now - this.#manifestFailedAt >= LIVE_MANIFEST_OUTAGE_MS
	}

	/**
	 * Whether YouTube refuses this video for good: DASH is the last resort once the SABR session was
	 * refused, so a 403 on DASH media whose URLs are still fresh is the same refusal. Asking again
	 * can't help, and Shaka's retries outlast `ACCESS_RECOVERY_INTERVAL_MS`, so reloads would repeat
	 * for ever behind a spinner.
	 */
	#mediaRefused(error: shaka.util.Error): boolean {
		const playback = this.#playback

		if (
			!this.#sabrRecoveryAttempted ||
			playback?.protocol !== 'dash' ||
			httpStatus(error) !== 403
		) {
			return false
		}

		const url = failedRequestUrl(error)
		const expiresAt = playbackExpiry(playback)

		return (
			url !== null &&
			this.#backend.requestKind(url) === 'media' &&
			(expiresAt === null || expiresAt * 1000 > Date.now())
		)
	}

	#failureMessage(cause: unknown): string {
		return cause instanceof shaka.util.Error && this.#mediaRefused(cause)
			? SABR_ATTESTATION_ERROR
			: errorMessage(cause)
	}

	#recoverSabr(error: shaka.util.Error, reportedErrors?: WeakSet<shaka.util.Error>): boolean {
		return (
			this.#recoverSabrAttestationStall(error, reportedErrors) ||
			this.#recoverSabrEnforcement(error, reportedErrors)
		)
	}

	#recoverAccess(error: shaka.util.Error, reportedErrors: WeakSet<shaka.util.Error>): boolean {
		const status = httpStatus(error)

		if (status === 403 && !this.#isLive) {
			const url = failedRequestUrl(error)

			if (url === null || this.#backend.requestKind(url) !== 'media') {
				return false
			}

			if (reportedErrors.has(error)) {
				return true
			}

			if (this.#recoverForbiddenSabr(error, reportedErrors)) {
				return true
			}

			if (this.#mediaRefused(error) || !this.#refreshExpiredUrls('forbidden')) {
				return false
			}

			reportedErrors.add(error)

			return true
		}

		const url = failedRequestUrl(error)

		if (status !== 401 || url === null || this.#backend.requestKind(url) === null) {
			return false
		}

		if (reportedErrors.has(error)) {
			return true
		}

		const renewal = this.#renewRefusedAccess()

		if (!renewal) {
			return false
		}

		reportedErrors.add(error)
		this.#cancelStreamingRetry()
		this.#streamingRetryPending = false
		this.#retryAfterAccessRecovery(renewal).catch((error_) => {
			invariant.warn('[player]', 'access recovery failed', error_)
		})

		return true
	}

	#recoverForbiddenSabr(
		error: shaka.util.Error,
		reportedErrors: WeakSet<shaka.util.Error>,
	): boolean {
		if (
			this.#playback?.protocol !== 'dash' ||
			!this.#playback.sources.includes('sabr') ||
			this.#forbiddenSabrSwitchAttempted ||
			this.#sabrRecoveryAttempted ||
			this.#playbackForUrlExpiry() === null
		) {
			return false
		}

		this.#forbiddenSabrSwitchAttempted = true
		reportedErrors.add(error)
		this.#diagnostics?.record('recovery', { action: 'forbidden-sabr-reload' })
		this.#urlsRecoveredAt = Date.now()
		this.#resetUrlExpiryRetry()
		this.#reloadExpiredUrls('sabr')

		return true
	}

	#playbackForUrlExpiry(): Playback | null {
		if (
			this.#disposed ||
			this.#isLive ||
			this.#airplay ||
			isWirelessTarget(this.#video) ||
			this.#loadingId !== null
		) {
			return null
		}

		return this.#playback
	}

	#refreshExpiredUrls(trigger: 'play' | 'forbidden' = 'play'): boolean {
		const now = Date.now()
		const playback = this.#playbackForUrlExpiry()

		if (playback === null || now - this.#urlsRecoveredAt < ACCESS_RECOVERY_INTERVAL_MS) {
			return false
		}

		if (trigger === 'play') {
			const expiresAt = playbackExpiry(playback)

			if (expiresAt === null || expiresAt * 1000 - now >= URL_REFRESH_MARGIN_MS) {
				return false
			}
		}

		this.#urlsRecoveredAt = now
		this.#resetUrlExpiryRetry()
		this.#diagnostics?.record('recovery', { action: 'url-expiry-reload' })
		this.#reloadExpiredUrls(playback.protocol)

		return true
	}

	#reloadExpiredUrls(protocol: Protocol) {
		this.#reload(protocol, undefined, 'url-expiry').catch((error) => {
			invariant.warn('[player]', 'URL expiry reload failed', error)
		})
	}

	#resetUrlExpiryRetry() {
		clearTimeout(this.#urlExpiryRetryTimer)
		this.#urlExpiryRetryTimer = undefined
		this.#urlExpiryRetryAttempts = 0
	}

	#scheduleUrlExpiryRetry(loadId: number, protocol: Protocol | undefined) {
		const delay = URL_EXPIRY_RETRY_DELAYS_MS.at(this.#urlExpiryRetryAttempts)

		if (delay === undefined) {
			return
		}

		this.#urlExpiryRetryTimer = setTimeout(() => {
			this.#urlExpiryRetryTimer = undefined
			const playback = this.#playbackForUrlExpiry()

			if (!this.#isCurrentLoad(loadId) || playback === null) {
				return
			}

			this.#urlExpiryRetryAttempts += 1
			this.#reloadExpiredUrls(protocol ?? playback.protocol)
		}, delay)
	}

	async #retryAfterAccessRecovery(renewal: Promise<boolean>) {
		const loadId = this.#loadId
		const renewed = await renewal

		if (!this.#isCurrentLoad(loadId)) {
			return
		}

		if (renewed) {
			this.#scheduleStreamingRetry(0)
		} else if (this.#accessLost) {
			this.#setStatus('error')
			this.#events.onError?.(SESSION_EXPIRED)
		} else {
			this.#scheduleStreamingRetry()
		}
	}

	#recoverSabrAttestationStall(
		error: shaka.util.Error,
		reportedErrors?: WeakSet<shaka.util.Error>,
	): boolean {
		if (!isSabrAttestationStall(error)) {
			return false
		}

		// Late failures from the replaced SABR session must not interrupt an in-flight load.
		if (reportedErrors?.has(error) === true || this.#loadingId !== null) {
			return true
		}

		const playback = this.#playback

		if (this.#disposed || playback?.protocol !== 'sabr') {
			return false
		}

		reportedErrors?.add(error)

		if (this.#sabrRecoveryAttempted || !playback.sources.includes('dash')) {
			// Unload can abort an in-flight load; keep its rejection from replacing this error.
			this.#loadId += 1
			const loadId = this.#loadId
			this.#loadingId = null
			// oxlint-disable-next-line eslint/no-void -- Unload stops requests for an attestation failure that cannot recover.
			void this.#unloadVideo()
				.catch((unloadError) => {
					invariant.warn('[player]', 'unload after SABR attestation failure failed', unloadError)
				})
				.then(() => {
					if (this.#disposed || loadId !== this.#loadId) {
						return
					}

					// Shaka emits buffering=false during unload, which would otherwise clear this error.
					this.#setStatus('error')
					this.#events.onError?.(SABR_ATTESTATION_ERROR)
				})

			return true
		}

		this.#sabrRecoveryAttempted = true
		this.#diagnostics?.record('recovery', { action: 'sabr-attestation-fallback' })
		invariant.warn('[player]', 'SABR attestation stalled; falling back to DASH')
		// oxlint-disable-next-line eslint/no-void -- Recovery uses the normal reload path, which reports failures.
		void this.#reload('dash', this.#video.paused)

		return true
	}

	#recoverSabrEnforcement(
		error: shaka.util.Error,
		reportedErrors?: WeakSet<shaka.util.Error>,
	): boolean {
		if (!isSabrEnforcementError(error)) {
			return false
		}

		if (reportedErrors?.has(error) === true) {
			return true
		}

		if (
			this.#disposed ||
			this.#playback?.protocol !== 'sabr' ||
			this.#sabrEnforcementRecoveryAttempted
		) {
			return false
		}

		this.#sabrEnforcementRecoveryAttempted = true
		reportedErrors?.add(error)
		this.#diagnostics?.record('recovery', { action: 'sabr-enforcement-reload' })
		// oxlint-disable-next-line eslint/no-void -- Recovery uses the existing load error reporting.
		void this.#reload('sabr', this.#video.paused)

		return true
	}

	/** Reloads a live stream whose requests fail for good, at most once per recovery interval. */
	#recoverLive(error: shaka.util.Error) {
		const now = performance.now()

		if (this.#loadingId !== null || now - this.#liveRecoveredAt < LIVE_RECOVERY_INTERVAL_MS) {
			return
		}

		// oxlint-disable-next-line eslint/no-void, typescript/no-unsafe-argument -- Shaka's runtime code is a number; recovery reports load errors.
		void this.#reloadLive(error.code, this.#video.paused)
	}

	#scheduleLiveRefresh(playback: Playback) {
		clearTimeout(this.#liveRefreshTimer)

		if (!this.#isLive || playback.manifest.kind !== 'url') {
			return
		}

		const expiresAt = urlExpiry(playback.manifest.url)

		if (expiresAt === null) {
			return
		}

		const delay = expiresAt * 1000 - URL_REFRESH_MARGIN_MS - Date.now()

		// A delay past setTimeout's 32-bit limit would fire at once and reload in a loop.
		if (delay <= 0 || delay > MAX_TIMEOUT_MS) {
			return
		}

		this.#liveRefreshTimer = setTimeout(() => {
			if (this.#loadingId !== null) {
				return
			}

			// oxlint-disable-next-line eslint/no-void -- Expiry refresh uses the existing live recovery retry path.
			void this.#reloadLive('url expiry', this.#video.paused)
		}, delay)
	}

	/**
	 * A fresh playback where the viewer is. Shaka keeps retrying the old URLs until the new playback
	 * arrives, so a fetch that fails (the server is unreachable too) shows the error and leaves that
	 * retry loop to resume playback when the network is back. A failure after that (the new manifest
	 * is unreachable) left nothing playing, so the next attempt is scheduled here with the same
	 * `paused`: the error stays on screen until one works, and any newer load, AirPlay or dispose()
	 * cancels it.
	 */
	async #reloadLive(reason: string | number, paused: boolean) {
		const protocol = this.#playback?.protocol

		if (protocol === undefined) {
			return
		}

		this.#liveRecoveredAt = performance.now()
		invariant.warn('[player]', 'reloading live playback', reason)

		if (!(await this.#reload(protocol, paused))) {
			this.#liveRecoveryTimer = setTimeout(() => {
				// oxlint-disable-next-line eslint/no-void
				void this.#reloadLive(reason, paused)
			}, LIVE_RECOVERY_INTERVAL_MS)
		}
	}
	//#endregion

	//#region Playback
	#installAirplaySource(player: shaka.Player, playback: Playback) {
		if (IS_IPHONE_MSE) {
			/*
			 * Safari on iOS keeps its last AirPlay route after a cast. With remote playback on, every later
			 * MediaSource load attaches to it and WebKit stops streaming (no segments are fetched), so the
			 * player never starts. youtube.com keeps it off on iPhone during MediaSource playback too.
			 * Shaka turns it on for its own HLS loads, so it is switched back off here.
			 */
			this.#video.disableRemotePlayback = true

			return
		}

		if (!IS_WEBKIT || playback.airplay === null) {
			return
		}

		/*
		 * Shaka's secondary source survives MediaSource resets (in-stream recovery on live) and
		 * keeps remote playback enabled. A plain <source> would be lost or pushed behind Shaka's blob
		 * source when Shaka recreates the MediaSource.
		 */

		// oxlint-disable-next-line anti-slop/no-reflect-get -- Shaka's private field; read by name, checked below
		const engine: unknown = Reflect.get(player, 'mediaSourceEngine_')

		if (
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			typeof engine === 'object' &&
			engine !== null &&
			'addSecondarySource' in engine &&
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			typeof engine.addSecondarySource === 'function'
		) {
			// oxlint-disable-next-line typescript/no-unsafe-call
			engine.addSecondarySource(absoluteUrl(playback.airplay.url), AIRPLAY_MIME)
		}
	}

	#canAirplay(playback: Playback) {
		return IS_WEBKIT && playback.airplay !== null && isWirelessTarget(this.#video)
	}

	async #enterRequestedAirplay(startTime?: number) {
		if (this.#airplayRequested && this.#playback !== null && this.#canAirplay(this.#playback)) {
			this.#airplayRequested = false
			await this.#enterAirplay(startTime)
		}
	}

	/** A new video or protocol while casting, which still needs a fresh receiver URL. */
	async #loadOnReceiver(
		playback: Playback,
		startTime: number | undefined,
		switching: PlaybackReload | undefined,
	) {
		// A new video plays. A reload keeps the viewer's pause, which an empty element doesn't show.
		const paused =
			switching !== undefined && this.#unreached() === null
				? this.#video.paused
				: (switching?.paused ?? false)

		this.#playback = playback
		this.#isLive = playback.mode === 'live'
		this.#events.onProtocol?.(playback.protocol, playback.sources)
		this.#events.onLive?.(this.#isLive)
		this.#airplay = false
		this.#airplayRequested = false
		await this.#enterAirplay(this.#startAt(playback, startTime) ?? 0, paused)
	}

	async #enterAirplay(startTime?: number, paused = this.#video.paused) {
		if (this.#airplay) {
			return
		}

		const playback = this.#playback
		const url = playback?.airplay?.url

		// No receiver URL (SABR, DRM): WebKit falls back to local playback, which keeps going.
		if (playback === null || url === undefined) {
			return
		}

		this.#airplay = true
		this.#protocolBeforeAirplay = playback.protocol
		clearTimeout(this.#liveRecoveryTimer)
		this.#liveRecoveryTimer = undefined
		clearTimeout(this.#liveRefreshTimer)
		const video = this.#video
		const time = startTime ?? video.currentTime
		this.#resume = { start: time, paused }
		// The receiver starts from `#resume`; until it has metadata, `readyState` says so.
		this.#resumePending = false
		// oxlint-disable-next-line eslint/no-plusplus
		const loadId = ++this.#loadId
		// A load that brought the video here is stale now, and would never report that it is over.
		this.#loadingId = null
		this.#receiverLoadId = loadId

		try {
			await this.#unloadVideo()
		} catch (error) {
			this.#settleReceiver(loadId)

			throw error
		}

		if (this.#disposed || loadId !== this.#loadId) {
			return
		}

		// Unloading clears playback state and its save timer; both are needed during a cast.
		this.#playback = playback
		this.#startSavingPosition()
		this.#startReceiver(absoluteUrl(url), { start: time, paused }, loadId)
		this.#setStatus('ready')
		this.#refreshQualityLevels('remote')
		this.#publishTracks()
	}

	/** Loads `url` for the receiver, which starts at `start` once it has metadata. */
	#startReceiver(url: string, { start, paused }: Resume, loadId: number) {
		const video = this.#video
		video.src = url
		video.addEventListener(
			'loadedmetadata',
			() => {
				if (!this.#airplay || loadId !== this.#loadId) {
					return
				}

				this.#settleReceiver(loadId)

				if (this.#isLive) {
					this.#startBehindEdge(start ?? 0, loadId)
				} else if (start !== undefined && start > 0) {
					video.currentTime = start
				}

				if (!paused) {
					video.play().catch(() => null)
				}
			},
			{ once: true, signal: this.#listeners.signal },
		)
		video.addEventListener(
			'error',
			() => {
				this.#settleReceiver(loadId)
			},
			{ once: true, signal: this.#listeners.signal },
		)
		video.load()
	}

	/** The receiver's start has run or failed: nothing plays the video by itself any more. */
	#settleReceiver(loadId: number) {
		if (this.#receiverLoadId === loadId) {
			this.#receiverLoadId = null
		}
	}

	/** Seeks the receiver to `offset` (negative) from the live edge, once it knows the window. */
	#startBehindEdge(offset: number, loadId: number) {
		if (offset >= 0) {
			return
		}

		const video = this.#video
		const events = ['durationchange', 'progress', 'canplay']

		const seek = () => {
			const { start, end } = this.seekRange()
			const current = this.#airplay && loadId === this.#loadId

			if (current && end <= start) {
				return
			}

			for (const event of events) {
				video.removeEventListener(event, seek)
			}

			if (current) {
				video.currentTime = Math.max(start, end + offset)
			}
		}

		for (const event of events) {
			video.addEventListener(event, seek, { signal: this.#listeners.signal })
		}

		seek()
	}

	async #exitAirplay() {
		if (!this.#airplay) {
			return
		}

		this.#airplay = false
		const video = this.#video
		// A receiver that left before its stream loaded never had the position: keep where it would start.
		const unreached = this.#unreached()
		const time = unreached?.start ?? video.currentTime
		const paused = unreached?.paused ?? video.paused
		const start = this.#isLive ? undefined : time
		this.#resume = { start, paused }
		video.removeAttribute('src')
		video.load()
		await this.#load(this.#videoId, start, this.#protocolBeforeAirplay, { paused })
	}

	/** Where a load starts: the asked-for time, or where the viewer left off. */
	#startAt({ durationSecs }: Playback, startTime: number | undefined): number | undefined {
		// A live start is relative to the edge (negative); an absolute `?t=` means nothing there.
		if (this.#isLive) {
			return startTime !== undefined && startTime < 0 ? startTime : undefined
		}

		// Resume where the viewer left off, unless they had (nearly) finished the video. The position is
		// applied by the player: asking YouTube to start mid-video changes the manifest and breaks SABR.
		// oxlint-disable-next-line eslint/no-nested-ternary
		const saved = this.#position.local
			? getPlaybackPosition(this.#videoId)
			: // oxlint-disable-next-line unicorn/no-nested-ternary
				this.#position.resume?.videoId === this.#videoId
				? this.#position.resume.seconds
				: 0

		const resumeAt =
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			durationSecs && saved > 0 && saved < durationSecs * RESUME_CUTOFF_RATIO ? saved : undefined

		return startTime ?? resumeAt
	}

	/** Shaka's `load()`, marked so a quality pick waits for it: see `selectQuality`. */
	async #loadShaka(player: shaka.Player, manifestUri: string, start: number | undefined) {
		const shakaLoad = {}
		this.#shakaLoad = shakaLoad

		try {
			await player.load(manifestUri, start)
		} finally {
			if (this.#shakaLoad === shakaLoad) {
				this.#shakaLoad = null
			}
		}
	}

	// oxlint-disable-next-line eslint/max-params
	async #loadPlayback(
		player: shaka.Player,
		playback: Playback,
		startTime: number | undefined,
		isStale: () => boolean,
		autoplay: boolean,
	) {
		// A stale load must attach nothing: no SABR adapter, no filters.
		if (isStale()) {
			return
		}

		this.#playback = playback
		this.#isLive = playback.mode === 'live'
		// VP9-in-TS cannot be transmuxed by Shaka.
		player.configure({
			preferredVideo:
				playback.manifest.kind === 'url' && playback.manifest.format === 'hls'
					? [{ codec: 'avc1', label: '', role: '', language: '', hdrLevel: '', layout: '' }]
					: [],
		})

		if (playback.drm) {
			player.configure({
				drm: { servers: { [WIDEVINE_DRM_SYSTEM]: absoluteUrl(playback.drm.licenseUrl) } },
			})
		}

		this.#configureLoad(player, playback)

		if (playback.sabr) {
			this.#initSabr(player, this.#videoId, playback.sabr, playback)
		}

		this.#registerRequestFilters(player)

		const { manifest } = playback

		const manifestUri =
			manifest.kind === 'mpd'
				? `data:application/dash+xml;charset=utf-8,${encodeURIComponent(manifest.mpd)}`
				: manifest.url

		if (isStale()) {
			return
		}

		await this.#loadShaka(player, manifestUri, this.#startAt(playback, startTime))

		if (isStale()) {
			return
		}

		this.#installAirplaySource(player, playback)
		this.#refreshQualityLevels('loaded')
		this.#publishTracks()
		this.#applyQueuedQuality()

		if (!autoplay) {
			return
		}

		this.#video.play().catch((error) => {
			if (error instanceof DOMException && error.name === 'NotAllowedError') {
				invariant.warn('[player]', 'autoplay was prevented by the browser')
			}
		})
	}

	#watchLiveVp9Latency(segmentSecs: number) {
		this.#latencyObserver?.disconnect()
		this.#latencyObserver = null

		if (
			typeof PerformanceObserver !== 'undefined' &&
			PerformanceObserver.supportedEntryTypes.includes('resource')
		) {
			this.#latencyObserver = new PerformanceObserver((list) => {
				for (const entry of list.getEntries()) {
					if (
						!(entry instanceof PerformanceResourceTiming) ||
						this.#backend.requestKind(new URL(entry.name)) !== 'media' ||
						entry.responseStart <= 0 ||
						entry.requestStart <= 0
					) {
						continue
					}

					this.#liveLatencies.push((entry.responseStart - entry.requestStart) / 1000)
					this.#liveLatencies = this.#liveLatencies.slice(-LATENCY_SAMPLES)
					const held = holdLiveVp9(this.#liveVp9Held, this.#liveLatencies, segmentSecs)

					if (held !== this.#liveVp9Held) {
						this.#liveVp9Held = held
						this.#applyQualityMode(this.#startup)
					}
				}
			})
			this.#latencyObserver.observe({ type: 'resource' })
		}
	}

	/**
	 * Sets every key that differs between loads. The Shaka player is reused and `configure()`
	 * persists, so a VOD must reset what a live stream set, or the live settings leak into it.
	 */
	#configureLoad(player: shaka.Player, { videoId, live, mode, protocol, manifest }: Playback) {
		/* Unload destroys Shaka's MediaSource and re-enables remote playback. Disable it again
		 * before the next load so a remembered AirPlay route cannot hide the variant tracks. */
		if (IS_IPHONE_MSE) {
			this.#video.disableRemotePlayback = true
		}

		const isLive = mode === 'live'
		// The delay and refresh below are tuned to DASH's segment length; an HLS playlist (a 30 s window,
		// its own target duration) is best left to Shaka's defaults.
		const tuned = isLive && protocol === 'dash'
		const dvrWindowSecs = isLive ? live?.dvrWindowSecs : null
		const segmentSecs = live?.segmentSecs ?? 2
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		const dvr = dvrWindowSecs ? { windowSecs: dvrWindowSecs } : null
		const formats = tuned ? (live?.vp9 ?? []) : []
		this.#liveRebufferingGoal = liveRebufferingGoal({ live: isLive, dash: tuned, segmentSecs })
		this.#rebufferingGoal = rebufferingGoal({
			liveGoal: this.#liveRebufferingGoal,
			started: false,
			seeking: false,
			bufferLimited: false,
		})

		if (formats.length > 0) {
			this.#watchLiveVp9Latency(segmentSecs)
		}

		player.configure({
			mediaSource: {
				/*
				 * Shaka hands ABR only variants of the playing codec unless codec switching is smooth. It
				 * keeps one codec per frame size (the cheapest), so a ladder mixes codecs: a 2.39:1 film
				 * had VP9 only at 256x128, started there and stayed at 144p at 12 Mbps; a SABR film had
				 * VP9 only at 720p30 and stayed at 720p at 51 Mbps (2026-11-14). The live VP9 levels above
				 * the H.264 ladder were reachable only by a manual pick for the same reason.
				 */
				codecSwitchingStrategy: shaka.config.CodecSwitchingStrategy.SMOOTH,
			},
			streaming: {
				// Wait for a few segments at startup and after a stall: Shaka's 0.01 resumes on any append,
				// and at the edge that means a stall every segment.
				bufferingGoal:
					isLive || USES_MANAGED_MEDIA_SOURCE
						? BASE_BUFFER.ahead
						: grownBufferAhead(this.#playingClock.playedMs / 1000),
				bufferBehind: BASE_BUFFER.behind,
				rebufferingGoal: this.#rebufferingGoal,
				/* SABR variants share one proxy: switching variants cannot fix an outage. */
				maxDisabledTime:
					protocol === 'sabr'
						? 0
						: shaka.util.PlayerConfiguration.createDefault().streaming.maxDisabledTime,
				segmentPrefetchLimit: tuned ? 2 : VOD_CONFIG.segmentPrefetchLimit,
			},
			manifest: {
				// Refresh once per segment (Shaka's default 3 s and our old 8 s both lag a 5 s segment).
				updatePeriod: tuned ? segmentSecs : VOD_CONFIG.updatePeriod,
				// Start ~3 segments behind the edge. The default (1.5 x minBufferTime) is 2.25 s, close
				// enough that the next segment is not yet published when it is needed.
				defaultPresentationDelay: tuned ? Math.max(3 * segmentSecs, 12) : 0,
				// NaN is Shaka's "no override".
				availabilityWindowOverride: dvr ? dvr.windowSecs : Number.NaN,
				dash: {
					manifestPreprocessorTXml: (node: shaka.extern.xml.Node) => {
						// Both pure helpers use the element subset of Shaka's TXml shape.
						const mpd: TXmlNode = node

						if (dvr !== null) {
							extendLiveDvrTimeline(mpd, { windowSecs: dvr.windowSecs })
						}

						if (formats.length > 0) {
							addLiveVp9(mpd, {
								formats,
								segmentUrl: (itag) => this.#backend.liveSegmentUrl(videoId, itag),
							})
						}
					},
				},
			},
		})

		if (!isLive) {
			// Mapped from the MPD's sizes now: Shaka picks its first variant while parsing it.
			player.configure(
				'abr.restrictions',
				this.#restrictions(this.#startup, manifestFrameSizes(manifest)),
			)
			this.#appliedRestrictions = ''

			return
		}

		// Keep the VOD startup cap and minimum floor, while seeding a suitable live estimate.
		this.#bandwidthSeed = startupBandwidth(true)
		player.configure('abr', {
			...LIVE_ABR_OVERRIDES,
			defaultBandwidthEstimate: this.#bandwidthSeed,
			enabled: this.#manualQuality === null,
			restrictions: this.#restrictions(true, []),
		})
		this.#appliedRestrictions = ''
	}
	//#endregion

	//#region SABR
	/** `videoId` is captured: a later `load()` changes `#videoId` before this adapter is disposed. */
	// oxlint-disable-next-line eslint/max-params
	#initSabr(player: shaka.Player, videoId: string, session: SabrSession, playback: Playback) {
		/* A failed direct resolution may return SABR again; another cold-start token would only
		 * replay the same freeze after the attempted DASH recovery. */
		playerInvariant(!this.#sabrRecoveryAttempted || playback.poTokenMinted, SABR_ATTESTATION_ERROR)

		const diagnostics = this.#diagnostics

		const sabr = new SabrStreamingAdapter({
			playerAdapter: new ShakaPlayerAdapter(diagnostics ?? undefined),
			clientInfo: session.clientInfo,
		})

		let lastProbeAt = Number.NEGATIVE_INFINITY
		let probePending = false
		const loadId = this.#loadId
		const controller = new AbortController()
		this.#sabrProbeAbort = controller

		sabr.onMintPoToken(async () => {
			if (
				!playback.poTokenMinted &&
				!this.#sabrProbeAttempted &&
				!probePending &&
				!controller.signal.aborted &&
				loadId === this.#loadId &&
				!this.#disposed &&
				performance.now() - lastProbeAt >= SABR_PROBE_INTERVAL_MS
			) {
				lastProbeAt = performance.now()
				probePending = true
				// oxlint-disable-next-line eslint/no-void -- The session keeps its own token while the availability probe runs.
				void this.#probeSabrMint(playback, loadId, controller.signal).finally(() => {
					probePending = false
				})
			}

			return playback.poToken ?? ''
		})

		let reloadPending: Promise<void> | null = null
		const isStale = () => controller.signal.aborted || !this.#isCurrentLoad(loadId)

		const reloadSession = async (reloadPlaybackContext: ReloadPlaybackContext) => {
			if (isStale()) {
				return
			}

			diagnostics?.record('recovery', { action: 'sabr-context-reload' })

			const context = ReloadPlaybackContext.encode(reloadPlaybackContext).finish()

			const post = async () => this.#backend.reloadSabr(videoId, context, controller.signal)

			let response = await post()

			if (
				!isStale() &&
				response.status === 401 &&
				(await this.#renewRefusedAccess()) === true &&
				!isStale()
			) {
				response = await post()
			}

			if (isStale()) {
				return
			}

			playerInvariant(response.ok, () => `SABR reload failed: HTTP ${response.status}`)

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const reload = (await response.json()) as SabrReload

			if (isStale()) {
				return
			}

			sabr.setStreamingURL(reload.streamingUrl)
			sabr.setUstreamerConfig(reload.ustreamerConfig)
			resetSabrSession(sabr)
			// A later play event must check the expiry of the URL the adapter now uses.
			session.streamingUrl = reload.streamingUrl
		}

		sabr.onReloadPlayerResponse(async (reloadPlaybackContext) => {
			reloadPending ??= reloadSession(reloadPlaybackContext).finally(() => {
				reloadPending = null
			})
			await reloadPending
		})

		sabr.setStreamingURL(session.streamingUrl)
		sabr.setServerAbrFormats(session.formats)
		sabr.setUstreamerConfig(session.ustreamerConfig)

		sabr.attach(player)
		this.#sabr = sabr
	}

	async #probeSabrMint(playback: Playback, loadId: number, signal: AbortSignal) {
		try {
			const mintable = await this.#backend.canMintPoToken(playback.videoId, signal)

			if (!mintable) {
				return
			}

			if (signal.aborted || loadId !== this.#loadId || this.#playback !== playback) {
				return
			}

			this.#sabrProbeAttempted = true
			await this.#reload('sabr', this.#video.paused, 'sabr-probe')
		} catch {
			// Keep the session's original token and stall watchdog while the minter retries.
		}
	}
	//#endregion

	//#region Networking
	#addHeaders(request: shaka.extern.Request) {
		Object.assign(request.headers, this.#backend.headers())
	}

	#clearNetworkRecovery() {
		this.#networkRecoveryPending = null
		clearInterval(this.#networkRecoveryTimer)
		this.#networkRecoveryTimer = undefined
	}

	#markNetworkRecovery(error: shaka.util.Error) {
		if (
			this.#disposed ||
			this.#isLive ||
			this.#loadingId !== null ||
			error.severity !== shaka.util.Error.Severity.CRITICAL ||
			error.category !== shaka.util.Error.Category.NETWORK ||
			(error.code !== shaka.util.Error.Code.HTTP_ERROR &&
				error.code !== shaka.util.Error.Code.TIMEOUT)
		) {
			return
		}

		this.#networkRecoveryPending = this.#loadId
		this.#networkRecoveryTimer ??= setInterval(() => {
			this.#probeNetworkRecovery()
		}, 30_000)
	}

	#probeNetworkRecovery() {
		const loadId = this.#networkRecoveryPending

		if (
			loadId === null ||
			this.#networkRecoveryProbe !== null ||
			this.#disposed ||
			Date.now() - this.#networkRecoveredAt < ACCESS_RECOVERY_INTERVAL_MS
		) {
			return
		}

		this.#networkRecoveryProbe = this.#recoverNetwork(loadId).finally(() => {
			this.#networkRecoveryProbe = null
		})
	}

	async #recoverNetwork(loadId: number) {
		try {
			const reachable = await this.#backend.reachable(AbortSignal.timeout(5000))

			if (
				!reachable ||
				this.#disposed ||
				loadId !== this.#loadId ||
				this.#networkRecoveryPending !== loadId ||
				this.#playback === null
			) {
				return
			}

			const { protocol } = this.#playback
			this.#clearNetworkRecovery()
			this.#networkRecoveredAt = Date.now()
			/*
			 * Reload like a URL expiry: the pause state is read at unload and a transient lookup failure
			 * is retried. Not awaited, so the probe lock covers only the health request.
			 */
			this.#reloadExpiredUrls(protocol)
		} catch {
			/* An unreachable server stays pending until the next wake or timer. */
		}
	}

	#watchWake(video: HTMLVideoElement, signal: AbortSignal) {
		const wake = () => {
			this.#probeNetworkRecovery()

			if (navigator.onLine) {
				this.#renewInBackground()
			}
		}

		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.visibilityState === 'visible') {
					wake()
				}
			},
			{ signal },
		)
		document.addEventListener('resume', wake, { signal })
		globalThis.addEventListener('pageshow', wake, { signal })
		globalThis.addEventListener('online', wake, { signal })
		video.addEventListener('play', wake, { signal })
	}

	#renewInBackground(force = false) {
		this.#ensureAccess(force).catch((error) => {
			invariant.warn('[player]', 'access renewal failed', error)
		})
	}

	#scheduleAccessCheck(delay: number, retry = false) {
		clearTimeout(this.#accessTimer)
		this.#accessTimer = setTimeout(() => {
			if (
				document.visibilityState === 'visible' &&
				navigator.onLine &&
				(!retry || (this.#backend.access()?.expiresAt ?? 0) > Date.now())
			) {
				this.#renewInBackground(true)
			}
		}, delay)
	}

	/** Schedule at expiry near the six-hour cap, where a renewal may return the same expiry. */
	#scheduleAccessRenewal(renewed = false) {
		const access = this.#backend.access()

		if (access === null || this.#disposed) {
			return
		}

		const remaining = access.expiresAt - Date.now()

		const delay =
			renewed && remaining <= ACCESS_RENEW_LEAD_MS
				? Math.max(ACCESS_RETRY_MS, remaining)
				: remaining - ACCESS_RENEW_LEAD_MS

		this.#scheduleAccessCheck(Math.max(0, delay))
	}

	#accessDue(): boolean {
		const access = this.#backend.access()

		return access !== null && access.expiresAt - ACCESS_RENEW_LEAD_MS <= Date.now()
	}

	#renewRefusedAccess(): Promise<boolean> | null {
		const now = Date.now()

		if (
			this.#backend.access() === null ||
			this.#disposed ||
			now - this.#accessRecoveredAt < ACCESS_RECOVERY_INTERVAL_MS
		) {
			return null
		}

		this.#accessRecoveredAt = now
		this.#diagnostics?.record('recovery', { action: 'ticket-renew' })

		return this.#ensureAccess(true)
	}

	async #ensureAccess(force = false): Promise<boolean> {
		const loadId = this.#loadId
		const flight = this.#accessRenewal
		const due = this.#accessDue()

		if (this.#disposed || this.#accessLost) {
			return false
		}

		// A previous load's renewal settles as stale, so access that is not due need not wait for it.
		if (flight !== null && (flight.loadId === loadId || force || due)) {
			const renewed = await flight.promise

			if (!this.#isCurrentLoad(loadId)) {
				return false
			}

			// The previous load still owns its request; give this load its own attempt once it settles.
			return flight.loadId === loadId ? renewed : this.#ensureAccess(force)
		}

		const access = this.#backend.access()

		if (access === null) {
			return true
		}

		if (this.#videoId !== '' && access.videoId !== this.#videoId) {
			return false
		}

		if (!force && !due) {
			return true
		}

		const promise = this.#refreshAccess(access, loadId).finally(() => {
			this.#accessRenewal = null
		})

		this.#accessRenewal = { loadId, promise }

		return promise
	}

	async #refreshAccess(access: PlayerAccess, loadId: number): Promise<boolean> {
		const isStale = () => !this.#isCurrentLoad(loadId) || this.#backend.access() !== access

		const result = await this.#backend.renewAccess({
			signal: this.#listeners.signal,
			wanted: () => !isStale(),
		})

		if (isStale()) {
			return false
		}

		clearTimeout(this.#accessTimer)

		if ('hold' in result) {
			result.hold()
			this.#scheduleAccessRenewal(true)

			return true
		}

		if (!result.retry) {
			this.#accessLost = true
		} else if (access.expiresAt > Date.now()) {
			this.#scheduleAccessCheck(ACCESS_RETRY_MS, true)
		}

		return false
	}

	/**
	 * Routes every request through the backend (the streaming URLs are bound to the server's IP),
	 * points license requests at the playback's license URL, and resets the manifest outage clock on
	 * every manifest response. Registered per load: `#unloadVideo` clears the filters.
	 */
	#registerRequestFilters(player: shaka.Player) {
		const networking = player.getNetworkingEngine()

		if (!networking) {
			return
		}

		// Runs after the SABR adapter's filter (registered first), which needs to see the original URLs.
		networking.registerRequestFilter(
			(type: shaka.net.NetworkingEngine.RequestType, request: shaka.extern.Request) => {
				const playback = this.#playback

				if (!playback) {
					return
				}

				if (type === shaka.net.NetworkingEngine.RequestType.LICENSE) {
					// The body is the raw challenge: the server wraps the request and unwraps the response.
					if (playback.drm) {
						request.uris[0] = absoluteUrl(playback.drm.licenseUrl)
					}

					this.#addHeaders(request)

					return
				}

				const url = new URL(request.uris[0])

				if (url.protocol !== 'https:' && url.protocol !== 'http:') {
					return
				}

				request.uris[0] = this.#backend.requestUrl(url).toString()
				this.#addHeaders(request)
			},
		)

		networking.registerResponseFilter(
			(type: shaka.net.NetworkingEngine.RequestType, response: shaka.extern.Response) => {
				if (type !== shaka.net.NetworkingEngine.RequestType.MANIFEST) {
					return
				}

				// A manifest that arrives (DASH MPD, HLS master or media playlist) ends a refresh outage.
				this.#manifestFailedAt = null

				if (this.#playback?.protocol === 'hls') {
					response.data = withoutDateRanges(response.data) ?? response.data
				}
			},
		)
	}
	//#endregion
}

/** The estimate a load starts from: a VOD's saved for this connection, else the default. */
function startupBandwidth(live: boolean): number {
	return seedEstimate({ saved: readBandwidth(currentConnectionKey()), live })
}

/** The Network Information API; only Chromium has it, and only Android and ChromeOS report `type`. */
function networkConnection(): EventTarget | null {
	return 'connection' in navigator && navigator.connection instanceof EventTarget
		? navigator.connection
		: null
}

/*
 * The kind of connection a saved estimate belongs to. `effectiveType` is left out: Chromium derives
 * it from its own throughput and RTT samples, so it moves within a session and says no more than
 * the estimate itself. `saveData` is a wish to spend less, not a different link.
 */
function currentConnectionKey(): string {
	const connection = networkConnection()
	const type = connection !== null && 'type' in connection ? connection.type : undefined

	return connectionKey(v.is(v.string(), type) ? type : undefined)
}

function isCellular(): boolean {
	const connection = networkConnection()

	return connection !== null && 'type' in connection && connection.type === 'cellular'
}

/** Cellular or data saver: don't spend their data on a long buffer. */
function isConstrainedConnection(): boolean {
	const connection = networkConnection()

	return (
		isCellular() ||
		(connection !== null && 'saveData' in connection && connection.saveData === true)
	)
}

/*
 * A token naming one load of a video. `crypto.randomUUID` needs a secure context, and
 * `Uint8Array.prototype.toBase64` needs Safari 18.2 (an iPad on iPadOS 17 has neither), so Shaka
 * encodes it.
 */
function loadToken(): string {
	return shaka.util.Uint8ArrayUtils.toBase64(crypto.getRandomValues(new Uint8Array(12)))
}

/** What `#restrictions` reads of a track: its frame, codec, and whether it is a live VP9 level. */
type RestrictedTrack = Omit<VideoTrack, 'active'> & {
	videoCodec?: string | null
	originalVideoId?: string | null
}

/** The sizes a built MPD declares; a manifest URL (live, HLS) is only read by Shaka. */
function manifestFrameSizes(manifest: Playback['manifest']): RestrictedTrack[] {
	return manifest.kind === 'mpd' ? mpdFrameSizes(manifest.mpd) : []
}

/** A video preference that filters nothing; adding it changes the preference without narrowing it. */
const ANY_VIDEO = { label: '', role: '', language: '', codec: '', hdrLevel: '', layout: '' }

/**
 * `selectVariantTrack` also pins Shaka's adaptation set to the picked track's exact codec string
 * (av01.0.08M.08), and ABR chooses only within that set: after a manual pick, Auto had one variant
 * and stayed at that quality (seen 2026-11-14). A changed video preference rebuilds the set from
 * the configured one. Called with ABR off right after a pick, so Shaka keeps the picked variant and
 * refetches only what arrived since the pick's own flush.
 */
function unpinVideoPreference(player: shaka.Player) {
	const { preferredVideo } = player.getConfiguration()
	player.configure('preferredVideo', [...preferredVideo, ANY_VIDEO])
	player.configure('preferredVideo', preferredVideo)
}

/** Switches to a picked track at once, dropping what is buffered of the old one. */
function switchTrack(player: shaka.Player, track: shaka.extern.Track) {
	player.selectVariantTrack(track, true)
	unpinVideoPreference(player)
}

function absoluteUrl(path: string): string {
	return new URL(path, location.origin).toString()
}

import type shaka from '@crutchcrew/shaka'

import { shakaSampleTimeMs } from './transfer-time'

/** The picture of a variant: what an upgrade has to improve, unlike its bandwidth. */
export interface VideoSize {
	width?: number | null
	height?: number | null
	frameRate?: number | null
}

/** What the ABR wrapper reads about playback when Shaka asks for a switch. */
export interface AbrPlayback {
	/** The video of the variant Shaka is streaming, or null before it streams one. */
	activeVideo: () => VideoSize | null
	isLive: () => boolean
	/** Seconds of media buffered ahead of the playhead. */
	bufferedAhead: () => number
	/** The playhead's media time, in seconds. */
	playhead: () => number
	/** The media element: a seek replaces what is buffered, so it drops the `LowerQualityMark`. */
	media: EventTarget
}

/** One switch Shaka's ABR asked for, with the playback it happens in. */
export interface AbrSwitch {
	from: VideoSize | null
	to: VideoSize | null
	live: boolean
	bufferedAhead: number
	/** Milliseconds since the last switch that cleared the buffer. */
	sinceLastSpliceMs: number
	/** Seconds a splice keeps ahead of the playhead (`spliceSafeMargin`). */
	safeMargin: number
}

/** Where a switch to a smaller picture began appending it, so an upgrade can keep what came before. */
export interface LowerQualityMark {
	/** The media time from which the smaller picture was appended, in seconds. */
	at: number
	/** The picture buffered before `at`. */
	before: VideoSize
}

/** Media kept ahead of the playhead when an upgrade clears the buffer (YouTube's 10 s). */
export const SPLICE_SAFE_MARGIN_SECS = 10

/** Clearing frees less than this beyond the safe margin isn't worth refetching for. */
const SPLICE_MIN_GAIN_SECS = 5

/** An estimate that oscillates around a rung refetches at most this often. */
const SPLICE_INTERVAL_MS = 10_000

function pixels({ width, height }: VideoSize): number {
	return (width ?? 0) * (height ?? 0)
}

/**
 * A larger picture, or the same size at a higher frame rate. Bandwidth isn't enough: a ladder mixes
 * codecs (one per size), so a smaller size can cost more, and an audio-only change raises it too.
 */
function improvesVideo(from: VideoSize, to: VideoSize): boolean {
	const fromPixels = pixels(from)
	const toPixels = pixels(to)

	return toPixels === fromPixels
		? (to.frameRate ?? 0) > (from.frameRate ?? 0)
		: toPixels > fromPixels
}

/**
 * The media an upgrade to `to` keeps ahead of the playhead: YouTube's 10 s, or everything before the
 * `mark` when the picture buffered there is at least as good as `to`. A cap that lifts (the page shown
 * again, a larger player) then clears only the smaller picture appended since the cap came, not the
 * better one buffered before it. A mark at or behind the playhead keeps the 10 s.
 */
export function spliceSafeMargin(
	mark: LowerQualityMark | null,
	to: VideoSize | null,
	playhead: number,
): number {
	if (mark === null || to === null || improvesVideo(mark.before, to)) {
		return SPLICE_SAFE_MARGIN_SECS
	}

	return Math.max(SPLICE_SAFE_MARGIN_SECS, mark.at - playhead)
}

/**
 * Whether an ABR switch drops the buffer past the safe margin so the new quality plays within about
 * 10 s. Shaka otherwise plays out everything buffered first, up to `bufferingGoal` (10-600 s).
 * YouTube's player does this for upgrades only: a downgrade keeps the buffered higher quality
 * (reverse engineered 2026-11-16). Live
 * buffers only to the edge, and the first choice has nothing buffered to replace. An upgrade is a
 * larger picture or a higher frame rate, not a higher bandwidth (`improvesVideo`).
 */
export function splicesUpgrade({
	from,
	to,
	live,
	bufferedAhead,
	sinceLastSpliceMs,
	safeMargin,
}: AbrSwitch): boolean {
	return (
		from !== null &&
		to !== null &&
		improvesVideo(from, to) &&
		!live &&
		bufferedAhead > safeMargin + SPLICE_MIN_GAIN_SECS &&
		sinceLastSpliceMs >= SPLICE_INTERVAL_MS
	)
}

/**
 * Shaka's ABR with upgrades spliced in early (`splicesUpgrade`), keeping the better picture buffered
 * before a downgrade (`spliceSafeMargin`), downgrades for decoding cleared (`clearingSwitches`), and
 * bandwidth samples timed from the first byte (`shakaSampleTimeMs`). Everything else passes through
 * to the wrapped manager.
 * Manual picks don't go through ABR, so they are unaffected.
 */
export class UpgradeSpliceAbrManager implements shaka.extern.AbrManager {
	readonly #inner: shaka.extern.AbrManager
	readonly #playback: AbrPlayback
	readonly #now: () => number
	readonly #listeners = new AbortController()
	#lastSpliceAt = Number.NEGATIVE_INFINITY
	#mark: LowerQualityMark | null = null
	/*
	 * The buffer end when an upgrade last passed through without a splice: the better picture is
	 * appended after it, so until the playhead gets there a worse one is still ahead, and a downgrade
	 * can't claim that what it leaves buffered is all the picture it leaves.
	 */
	#worseUntil = Number.NEGATIVE_INFINITY
	/** Set while `clearingSwitches` runs. */
	#clearing = false

	public constructor(
		inner: shaka.extern.AbrManager,
		playback: AbrPlayback,
		now: () => number = () => performance.now(),
	) {
		this.#inner = inner
		this.#playback = playback
		this.#now = now
		playback.media.addEventListener(
			'seeking',
			() => {
				this.#mark = null
			},
			{ signal: this.#listeners.signal },
		)
	}

	public init(
		switchCallback: shaka.extern.AbrManager.SwitchCallback,
		disableStreamCallback: shaka.extern.AbrManager.DisableStreamCallback,
	): void {
		this.#inner.init((variant, clearBuffer, safeMargin) => {
			const now = this.#now()
			const from = this.#playback.activeVideo()
			const to = variant.video
			const playhead = this.#playback.playhead()
			const bufferedAhead = this.#playback.bufferedAhead()
			const margin = spliceSafeMargin(this.#mark, to, playhead)

			const splice = splicesUpgrade({
				from,
				to,
				live: this.#playback.isLive(),
				bufferedAhead,
				sinceLastSpliceMs: now - this.#lastSpliceAt,
				safeMargin: margin,
			})

			if (splice) {
				this.#lastSpliceAt = now
				this.#mark = null
				switchCallback(variant, true, margin)

				return
			}

			const [clears, keeps] = this.#clearing
				? [true, SPLICE_SAFE_MARGIN_SECS]
				: [clearBuffer, safeMargin]

			/*
			 * A spliced upgrade leaves at most 10 s of the worse picture, played before the next splice
			 * may run. One that passes through leaves everything buffered, so no mark until it plays out.
			 * A mark already ahead stays: what is before it doesn't change.
			 */
			if (from !== null && to !== null && improvesVideo(from, to)) {
				this.#worseUntil = Math.max(this.#worseUntil, playhead + bufferedAhead)
			}

			/* A smaller picture marks where it starts. A mark still ahead stays: everything before it is
			 * the better picture, and a later downgrade starts after it. */
			if (
				from !== null &&
				to !== null &&
				improvesVideo(to, from) &&
				this.#worseUntil <= playhead &&
				(this.#mark === null || this.#mark.at <= playhead)
			) {
				const kept = clears === true ? Math.min(keeps ?? 0, bufferedAhead) : bufferedAhead
				this.#mark = { at: playhead + kept, before: from }
			}

			switchCallback(variant, clears, keeps)
		}, disableStreamCallback)
	}

	/**
	 * Passes the switches Shaka asks for while `change` runs with everything past the safe margin
	 * cleared, for a downgrade because decoding fell behind: what is buffered at the size that fell
	 * behind would otherwise play out first, dropping frames, for up to the buffering goal. Shaka
	 * switches within `configure` (`enable` calls `trySuggestStreams`), so new restrictions set in
	 * `change` switch inside it.
	 */
	public clearingSwitches(change: () => void): void {
		this.#clearing = true

		try {
			change()
		} finally {
			this.#clearing = false
		}
	}

	public chooseVariant(preferFastSwitching?: boolean): shaka.extern.Variant {
		return this.#inner.chooseVariant(preferFastSwitching)
	}

	public configure(config: shaka.extern.AbrConfiguration): void {
		this.#inner.configure(config)
	}

	/** A manual pick replaces what Auto buffered, whether or not Shaka flushes it with a seek. */
	public disable(): void {
		this.#mark = null
		this.#inner.disable()
	}

	public enable(): void {
		this.#inner.enable()
	}

	public getBandwidthEstimate(): number {
		return this.#inner.getBandwidthEstimate()
	}

	public playbackRateChanged(rate: number): void {
		this.#inner.playbackRateChanged(rate)
	}

	public release(): void {
		this.#listeners.abort()
		this.#inner.release()
	}

	// oxlint-disable-next-line eslint/max-params -- Shaka's AbrManager interface fixes this signature.
	public segmentDownloaded(
		deltaTimeMs: number,
		numBytes: number,
		allowSwitch: boolean,
		request?: shaka.extern.Request,
		context?: shaka.extern.RequestContext,
	): void {
		const sampleMs = shakaSampleTimeMs(deltaTimeMs, request)
		this.#inner.segmentDownloaded(sampleMs, numBytes, allowSwitch, request, context)
	}

	public setCmsdManager(cmsdManager: shaka.util.CmsdManager | null): void {
		this.#inner.setCmsdManager(cmsdManager)
	}

	public setMediaElement(mediaElement: HTMLMediaElement | null): void {
		this.#inner.setMediaElement(mediaElement)
	}

	public setVariants(variants: shaka.extern.Variant[], isLowLatency: boolean): boolean {
		return this.#inner.setVariants(variants, isLowLatency)
	}

	/** Shaka stops the manager when it unloads, so a load starts without a mark. */
	public stop(): void {
		this.#mark = null
		this.#worseUntil = Number.NEGATIVE_INFINITY
		this.#inner.stop()
	}

	public trySuggestStreams(): void {
		this.#inner.trySuggestStreams()
	}
}

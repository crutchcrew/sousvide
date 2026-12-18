/*
 * How a decode cap (decode-caps.ts) is given back. A cap only holds a device down while it is
 * true: a height above it that plays smooth for `RECOVERY_MS` raises it, whether the viewer picked
 * that height or Auto tried it (`decodeProbe`). Kept apart from the engine, without Shaka or
 * storage, so the rules have a spec.
 */
import {
	currentDecodeCaps,
	currentDecodeLimits,
	DECODE_CAP_MAX_AGE_MS,
	decodeKey,
	storedDecodeCeiling,
	type CodecTrack,
	type DecodeCap,
	type DecodeCaps,
	type DecodeLimits,
	type ProbeState,
} from './decode-caps'
import type { FrameVerdict } from './dropped-frames'
import { nominalHeight } from './quality'

/** A height above a cap that plays this long without falling behind raises the cap to it. */
export const RECOVERY_MS = 30_000

/**
 * Auto held at a stored cap that plays this long without falling behind, over any number of
 * loads, tries one step above.
 */
export const PROBE_AFTER_MS = 10 * 60_000

/** A key whose try above its cap fell behind isn't tried again for this long, doubling each time. */
export const PROBE_BACKOFF_MS = 7 * 24 * 60 * 60_000

/** How long one key at one size has played without falling behind. */
export interface SmoothRun {
	key: string
	height: number
	playedMs: number
}

/**
 * The run after a frame check of `elapsedMs` at `key` and the nominal `height` on screen. Falling
 * behind ends it; a check that says nothing (a size change, too few frames) keeps it without
 * counting; another key or size starts over.
 */
export function nextSmoothRun(
	run: SmoothRun | null,
	{ key, height, verdict }: { key: string; height: number; verdict: FrameVerdict },
	elapsedMs: number,
): SmoothRun | null {
	if (verdict === 'behind') {
		return null
	}

	const current = run?.key === key && run.height === height ? run : { key, height, playedMs: 0 }

	return verdict === 'smooth' ? { ...current, playedMs: current.playedMs + elapsedMs } : current
}

/** The step a probe tries on one ladder. */
export interface CapStep {
	/** The highest nominal height the stored caps allow. */
	top: number
	/** The next height up, which they keep out. */
	next: number
	/** The keys whose caps keep `next` out. */
	keys: readonly string[]
}

/** The step above the stored caps on a ladder of `tracks`; null when they keep no height out. */
export function capStep(
	tracks: readonly CodecTrack[],
	caps: DecodeCaps,
	now: number,
): CapStep | null {
	const current = currentDecodeCaps(caps, now)
	const ceiling = storedDecodeCeiling(tracks, current, now)

	const named = tracks.flatMap(({ width, height, frameRate, videoCodec }) =>
		height === null || height === 0
			? []
			: [{ height: nominalHeight(width, height), key: decodeKey(videoCodec, frameRate) }],
	)

	const top = Math.max(...named.flatMap(({ height }) => (height <= ceiling ? [height] : [])))
	const next = Math.min(...named.flatMap(({ height }) => (height > ceiling ? [height] : [])))

	if (top === -Infinity || next === Infinity) {
		return null
	}

	const keys = new Set(
		named.flatMap(({ height, key }) =>
			height === next && key !== null && current.some((cap) => cap.key === key && cap.height < next)
				? [key]
				: [],
		),
	)

	return { top, next, keys: [...keys] }
}

/** The probe state of capped `key`, or a fresh one. */
function probeOf(limits: DecodeLimits, key: string): ProbeState {
	return (
		limits.probes.find((probe) => probe.key === key) ?? {
			key,
			smoothMs: 0,
			failures: 0,
			failedAt: 0,
		}
	)
}

/** `limits` with `probe` in place of its key's. */
function withProbe(limits: DecodeLimits, probe: ProbeState): DecodeLimits {
	return {
		...limits,
		probes: [...limits.probes.filter(({ key }) => key !== probe.key), probe],
	}
}

/**
 * The limits after Auto, held by the stored caps and by nothing lower, played `elapsedMs` clean
 * and smooth at the highest height they allow: the time counts toward trying the step above for
 * every key that keeps it out (`CapStep.keys`). It is kept between loads, so a viewer of short
 * videos gets there too.
 */
export function afterSmoothAtCap(
	limits: DecodeLimits,
	{ keys, elapsedMs }: { keys: readonly string[]; elapsedMs: number },
	now: number,
): DecodeLimits {
	const current = currentDecodeLimits(limits, now)

	return keys.reduce((each, key) => {
		const probe = probeOf(each, key)

		return each.caps.some((cap) => cap.key === key)
			? withProbe(each, {
					...probe,
					// Past the threshold more time changes nothing, so the stored value stops changing.
					smoothMs: Math.min(PROBE_AFTER_MS, probe.smoothMs + elapsedMs),
				})
			: each
	}, current)
}

/**
 * Until when a key isn't tried above `cap` after tries that fell behind: 7 days after the first,
 * doubling with each one after, and never past the cap's own expiry.
 */
export function probeBackoffUntil(probe: ProbeState, cap: DecodeCap): number {
	if (probe.failures === 0) {
		return Number.NEGATIVE_INFINITY
	}

	return Math.min(
		probe.failedAt + PROBE_BACKOFF_MS * 2 ** (probe.failures - 1),
		cap.savedAt + DECODE_CAP_MAX_AGE_MS,
	)
}

/**
 * The caps for the rest of a video that tries `step`: those of `step.keys` raised to its next
 * height. Null when it isn't time: every key needs `PROBE_AFTER_MS` of smooth play at the cap,
 * and none may be backing off from a try that fell behind. Without this a device that never picks
 * a quality by hand would never get a cap back.
 */
export function decodeProbe(limits: DecodeLimits, step: CapStep, now: number): DecodeCaps | null {
	const current = currentDecodeLimits(limits, now)

	const due =
		step.keys.length > 0 &&
		step.keys.every((key) => {
			const cap = current.caps.find((each) => each.key === key)
			const probe = probeOf(current, key)

			return (
				cap !== undefined &&
				probe.smoothMs >= PROBE_AFTER_MS &&
				now >= probeBackoffUntil(probe, cap)
			)
		})

	if (!due) {
		return null
	}

	return current.caps.map(({ key, height, savedAt }) => ({
		key,
		height: step.keys.includes(key) ? Math.max(height, step.next) : height,
		savedAt,
	}))
}

/**
 * The limits after a try above `key`'s cap fell behind: its smooth time starts over, and it isn't
 * tried again until `probeBackoffUntil`.
 */
export function afterFailedProbe(limits: DecodeLimits, key: string, now: number): DecodeLimits {
	const current = currentDecodeLimits(limits, now)

	if (!current.caps.some((cap) => cap.key === key)) {
		return current
	}

	const probe = probeOf(current, key)

	return withProbe(current, { key, smoothMs: 0, failures: probe.failures + 1, failedAt: now })
}

/**
 * The caps after `run`, or null when they don't change. A run above its key's cap that played
 * `RECOVERY_MS` raises the cap to the height it played: the device has shown it decodes that.
 */
export function recoveredDecodeCaps(
	caps: DecodeCaps,
	run: SmoothRun,
	now: number,
): DecodeCaps | null {
	const current = currentDecodeCaps(caps, now)
	const cap = current.find(({ key }) => key === run.key)

	if (cap === undefined || run.height <= cap.height || run.playedMs < RECOVERY_MS) {
		return null
	}

	return [
		...current.filter(({ key }) => key !== run.key),
		{ key: run.key, height: run.height, savedAt: now },
	]
}

/**
 * The limits after `run`, or null when they don't change: `recoveredDecodeCaps`, and the raised
 * key's probe state starts over, since its old tries were of a lower cap.
 */
export function recoveredDecodeLimits(
	limits: DecodeLimits,
	run: SmoothRun,
	now: number,
): DecodeLimits | null {
	const current = currentDecodeLimits(limits, now)
	const caps = recoveredDecodeCaps(current.caps, run, now)

	return caps === null
		? null
		: { ...current, caps, probes: current.probes.filter(({ key }) => key !== run.key) }
}

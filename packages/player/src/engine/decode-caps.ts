/*
 * What this device can't decode, remembered across videos. `#checkDroppedFrames` (engine.ts) caps
 * Auto below the size on screen once decoding falls behind, but only for that video, so every new
 * video relearned the limit by dropping frames first. YouTube keeps such a cap per codec and frame
 * rate class for 30 days. Kept apart from the engine,
 * without Shaka or storage, so the rules have a spec.
 */
import { nominalHeight, rungBelow } from './quality'

/** A cap is forgotten this long after it was set or last raised, as YouTube's is. */
export const DECODE_CAP_MAX_AGE_MS = 30 * 24 * 60 * 60_000

/** A first fall behind is forgotten this long after it, unless another load confirms it. */
export const STRIKE_MAX_AGE_MS = 7 * 24 * 60 * 60_000

/** The lowest nominal height a strike or cap names: YouTube's ladder starts at 144p. */
export const LOWEST_DECODE_HEIGHT = 144

/** The largest nominal height variants of one key (`decodeKey`) decode, and when that was learned. */
export interface DecodeCap {
	key: string
	height: number
	savedAt: number
}

/** At most one cap per key. */
export type DecodeCaps = readonly DecodeCap[]

/**
 * A key that fell behind at the nominal `height` on one load (`load`, a token per load), not yet
 * confirmed by another. It limits nothing: one load can fall behind for reasons of its own (a busy
 * machine, a background tab's work), so only a second load saves a cap.
 */
export interface DecodeStrike {
	key: string
	height: number
	load: string
	struckAt: number
}

/**
 * What leads to trying the height above a key's cap (decode-recovery.ts): the clean, smooth time
 * Auto has played held at the cap, summed over loads, and the tries above it that fell behind.
 */
export interface ProbeState {
	key: string
	/** Clean, smooth play at the cap since the key last fell behind, over every load. */
	smoothMs: number
	/**
	 * Tries above the cap that fell behind. A raise starts the key's probe state over; a lower cap keeps
	 * the count, so the backoff after it stays as long.
	 */
	failures: number
	/** When the last of those fell behind; 0 before the first. */
	failedAt: number
}

/** What is kept between videos: the caps, the first falls behind that may become caps, and probes. */
export interface DecodeLimits {
	caps: DecodeCaps
	/** At most one per key. */
	strikes: readonly DecodeStrike[]
	/** At most one per capped key. */
	probes: readonly ProbeState[]
}

/** The part of a Shaka variant track the caps read. */
export interface CodecTrack {
	width: number | null
	height: number | null
	frameRate: number | null
	videoCodec?: string | null
}

/** Codec families by the codec string's first part; others go by that part as it is. */
const FAMILIES = new Map([
	['vp09', 'vp9'],
	['vp9', 'vp9'],
	['av01', 'av01'],
	['avc1', 'h264'],
	['avc3', 'h264'],
	['hev1', 'hevc'],
	['hvc1', 'hevc'],
])

/**
 * The key a variant's cap is kept under: its codec family plus YouTube's frame rate class, `p60`
 * above 49 fps and `p48` above 32 (`vp9`, `vp9p60`, `av01p48`). 10-bit streams, which YouTube
 * serves for HDR, decode slower than 8-bit, so they have caps of their own: VP9 profile 2
 * (`vp09.02…`) is `vp9hdr`, and AV1 at bit depth 10 (`av01.0.12M.10`) is `av01hdr`. Null without
 * a codec.
 */
export function decodeKey(
	codec: string | null | undefined,
	frameRate: number | null,
): string | null {
	const parts = codec?.toLowerCase().split('.') ?? []
	const fourcc = parts.at(0)

	if (fourcc === undefined || fourcc === '') {
		return null
	}

	const family = FAMILIES.get(fourcc) ?? fourcc

	const tenBit =
		(family === 'vp9' && parts.at(1) === '02') || (family === 'av01' && parts.at(3) === '10')

	const hdr = tenBit ? 'hdr' : ''

	return `${family}${hdr}${frameRateClass(frameRate ?? 0)}`
}

function frameRateClass(fps: number): string {
	if (fps > 49) {
		return 'p60'
	}

	return fps > 32 ? 'p48' : ''
}

/** Whether `at` lies within `maxAgeMs` before `now`. A date in the future (a clock set back) doesn't. */
function within(at: number, now: number, maxAgeMs: number): boolean {
	return at <= now && now - at <= maxAgeMs
}

/** The caps set within the last 30 days. */
export function currentDecodeCaps(caps: DecodeCaps, now: number): DecodeCaps {
	return caps.filter(({ savedAt }) => within(savedAt, now, DECODE_CAP_MAX_AGE_MS))
}

/**
 * The caps set within the last 30 days, the strikes within the last 7, and the probe states of
 * keys still capped: a cap that expires takes its smooth time and failed tries with it.
 */
export function currentDecodeLimits(
	{ caps, strikes, probes }: DecodeLimits,
	now: number,
): DecodeLimits {
	const current = currentDecodeCaps(caps, now)

	return {
		caps: current,
		strikes: strikes.filter(({ struckAt }) => within(struckAt, now, STRIKE_MAX_AGE_MS)),
		probes: probes.filter(
			({ key, failedAt }) => failedAt <= now && current.some((cap) => cap.key === key),
		),
	}
}

/** `caps` with `cap` in place of its key's. */
function withCap(caps: DecodeCaps, cap: DecodeCap): DecodeCaps {
	return [...caps.filter(({ key }) => key !== cap.key), cap]
}

/**
 * The nominal height Auto stays at or below on a load with `tracks`, or Infinity when no cap
 * applies. A cap only judges the variants of its own key, but Shaka's restrictions are by height
 * alone and ABR may pick any variant at an allowed height, so the ceiling is just below the lowest
 * height where any variant is above its key's cap. Where keys mix at one height (720p30 and
 * 720p60, say, with only `vp9p60` capped at 480) the height goes: allowing it would let Auto pick
 * the variant known to drop frames.
 */
export function storedDecodeCeiling(
	tracks: readonly CodecTrack[],
	caps: DecodeCaps,
	now: number,
): number {
	const current = currentDecodeCaps(caps, now)

	const over = tracks.flatMap(({ width, height, frameRate, videoCodec }) => {
		const key = decodeKey(videoCodec, frameRate)
		const cap = current.find((each) => each.key === key)

		if (cap === undefined || height === null || height === 0) {
			return []
		}

		const nominal = nominalHeight(width, height)

		return nominal > cap.height ? [nominal] : []
	})

	return over.length === 0 ? Infinity : Math.min(...over) - 1
}

/**
 * The caps after decoding variants of `key` fell behind at the nominal `height`: the key is capped
 * one ladder step below it, or stays as it was if it already was that low. Only a lower cap starts
 * its 30 days again, so falls that teach nothing new can't keep a cap alive. Nothing below 144p to
 * cap to, so a fall there changes nothing.
 */
export function lowerDecodeCap(
	caps: DecodeCaps,
	{ key, height }: { key: string; height: number },
	now: number,
): DecodeCaps {
	const current = currentDecodeCaps(caps, now)
	const below = rungBelow(height)

	if (below === null) {
		return current
	}

	const previous = current.find((cap) => cap.key === key)?.height ?? Infinity

	return below < previous ? withCap(current, { key, height: below, savedAt: now }) : current
}

/**
 * The limits after decoding variants of `key` fell behind at the nominal `height` on `load`. The
 * first fall is a strike. A fall on another load within 7 days caps the key one ladder step below
 * the higher of the two heights, the size both loads fell behind at (a device that can't decode
 * 1080p can't decode 1440p either), and clears the strike. More falls on the strike's own load
 * change nothing: the in-video cap already holds that video. Any fall starts the key's smooth time
 * toward a probe over. A fall below 144p counts nothing more.
 */
export function afterDecodeTrip(
	limits: DecodeLimits,
	{ key, height, load }: { key: string; height: number; load: string },
	now: number,
): DecodeLimits {
	const current = currentDecodeLimits(limits, now)
	const strike = current.strikes.find((each) => each.key === key)

	const probes = current.probes.map((probe) =>
		probe.key === key ? { ...probe, smoothMs: 0 } : probe,
	)

	// A frame below the ladder (192x108) has nothing below it to cap to.
	if (height < LOWEST_DECODE_HEIGHT) {
		return { ...current, probes }
	}

	if (strike === undefined) {
		return {
			...current,
			strikes: [...current.strikes, { key, height, load, struckAt: now }],
			probes,
		}
	}

	if (strike.load === load) {
		return { ...current, probes }
	}

	const caps = lowerDecodeCap(current.caps, { key, height: Math.max(strike.height, height) }, now)

	return { caps, strikes: current.strikes.filter((each) => each !== strike), probes }
}

/**
 * The variant on screen, from the frame size the element shows. A manual pick or a steady Auto has
 * the active track there; otherwise, of the variants that size, the highest frame rate, the one
 * most likely to fall behind.
 */
export function onScreenTrack<Track extends CodecTrack & { active: boolean }>(
	tracks: readonly Track[],
	{ width, height }: { width: number; height: number },
): Track | null {
	const shown = tracks.filter((track) => track.width === width && track.height === height)

	return (
		shown.find((track) => track.active) ??
		shown.toSorted((a, b) => (b.frameRate ?? 0) - (a.frameRate ?? 0)).at(0) ??
		null
	)
}

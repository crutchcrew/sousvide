import * as v from 'valibot'

import type { Protocol } from '../playback'
import {
	savedEstimate,
	SHARED_CONNECTION,
	withEstimate,
	type SavedEstimates,
} from './bandwidth-memory'
import {
	CAPTION_BACKGROUNDS,
	CAPTION_COLORS,
	CAPTION_SIZES,
	DEFAULT_CAPTION_STYLE,
	type CaptionStyle,
} from './captions'
import { currentDecodeLimits, LOWEST_DECODE_HEIGHT, type DecodeLimits } from './decode-caps'

/*
 * The saved volume: the one place it is read and written. The level and the muted flag share one
 * value so unmuting can restore the level that was set before muting.
 */
const VOLUME_KEY = 'youtube_player_volume'

const volumeSchema = v.object({
	level: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
	muted: v.boolean(),
})

export type SavedVolume = v.InferOutput<typeof volumeSchema>

const DEFAULT_VOLUME: SavedVolume = { level: 1, muted: false }

/** The saved volume level (0 to 1) and muted state, or full volume unmuted when nothing valid is stored. */
export function readVolume(): SavedVolume {
	try {
		const volume = v.safeParse(volumeSchema, JSON.parse(localStorage.getItem(VOLUME_KEY) ?? 'null'))

		return volume.success ? volume.output : DEFAULT_VOLUME
	} catch {
		return DEFAULT_VOLUME
	}
}

export function writeVolume(volume: SavedVolume): void {
	try {
		localStorage.setItem(VOLUME_KEY, JSON.stringify(volume))
	} catch {
		// Storage is only a convenience.
	}
}

const CAPTION_STYLE_KEY = 'youtube_player_caption_style'

/* Each field falls back on its own, so one bad value doesn't drop the viewer's other choices. */
const captionStyleSchema = v.object({
	size: v.fallback(v.picklist(CAPTION_SIZES), DEFAULT_CAPTION_STYLE.size),
	color: v.fallback(v.picklist(CAPTION_COLORS), DEFAULT_CAPTION_STYLE.color),
	background: v.fallback(v.picklist(CAPTION_BACKGROUNDS), DEFAULT_CAPTION_STYLE.background),
})

/** The saved caption style, with the default for whatever isn't stored or isn't valid. */
export function readCaptionStyle(): CaptionStyle {
	try {
		const style = v.safeParse(
			captionStyleSchema,
			JSON.parse(localStorage.getItem(CAPTION_STYLE_KEY) ?? 'null'),
		)

		return style.success ? style.output : DEFAULT_CAPTION_STYLE
	} catch {
		return DEFAULT_CAPTION_STYLE
	}
}

export function writeCaptionStyle(style: CaptionStyle): void {
	try {
		localStorage.setItem(CAPTION_STYLE_KEY, JSON.stringify(style))
	} catch {
		// Storage is only a convenience.
	}
}

export type PlaybackKind = 'vod' | 'live'

const PROTOCOL_KEY = 'youtube_player_protocol'

const PROTOCOLS: Protocol[] = ['dash', 'sabr', 'hls']

/** The protocol the viewer last chose for videos (`vod`) or live streams (`live`), if any. */
export function readProtocol(kind: PlaybackKind): Protocol | undefined {
	try {
		const value = localStorage.getItem(`${PROTOCOL_KEY}_${kind}`)

		return PROTOCOLS.find((protocol) => protocol === value)
	} catch {
		return undefined
	}
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function writeProtocol(kind: PlaybackKind, protocol: Protocol) {
	try {
		localStorage.setItem(`${PROTOCOL_KEY}_${kind}`, protocol)
	} catch {
		// Storage is only a convenience.
	}
}

const AMBIENT_KEY = 'youtube_player_ambient'

/** Whether the ambient glow around the player is on (the default). */
export function readAmbient(): boolean {
	try {
		return localStorage.getItem(AMBIENT_KEY) !== 'off'
	} catch {
		return true
	}
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function writeAmbient(on: boolean) {
	try {
		localStorage.setItem(AMBIENT_KEY, on ? 'on' : 'off')
	} catch {
		// Storage is only a convenience.
	}
}

/*
 * Shaka's last VOD bandwidth estimate, one per kind of connection (bandwidth-memory.ts), so the next
 * load starts from it instead of a fixed guess (a 2.39:1 film started at 144p on Shaka's 1 Mbps).
 */
const BANDWIDTH_KEY = 'youtube_player_bandwidth'

const savedEstimateSchema = v.object({
	bitsPerSecond: v.pipe(v.number(), v.minValue(1)),
	savedAt: v.number(),
})

/*
 * Each connection's entry is parsed on its own, so one invalid entry doesn't drop the others (and
 * the next write doesn't erase them).
 */
function readEstimates(): SavedEstimates {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(BANDWIDTH_KEY) ?? 'null')
		const single = v.safeParse(savedEstimateSchema, stored)

		// Before 2026-11-16 one estimate was kept for every connection.
		if (single.success) {
			return { [SHARED_CONNECTION]: single.output }
		}

		if (!v.is(v.record(v.string(), v.unknown()), stored)) {
			return {}
		}

		return Object.fromEntries(
			Object.entries(stored).flatMap(([key, entry]) => {
				const saved = v.safeParse(savedEstimateSchema, entry)

				return saved.success ? [[key, saved.output]] : []
			}),
		)
	} catch {
		return {}
	}
}

/** The estimate saved for the connection `key`, or null when there is none or it has expired. */
export function readBandwidth(key: string, now = Date.now()): number | null {
	return savedEstimate(readEstimates(), key, now)
}

/** Keeps `bitsPerSecond` for the connection `key`, leaving the other connections' estimates. */
export function writeBandwidth(key: string, bitsPerSecond: number, now = Date.now()): void {
	if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) {
		return
	}

	try {
		const estimates = withEstimate(readEstimates(), key, { bitsPerSecond, savedAt: now })
		localStorage.setItem(BANDWIDTH_KEY, JSON.stringify(estimates))
	} catch {
		// Storage is only a convenience.
	}
}

/*
 * What this device can't decode, by codec and frame rate class (decode-caps.ts), so the next video
 * starts below it instead of dropping frames to relearn it. Each cap expires 30 days after it was
 * set, and each strike (a first fall behind, not yet a cap) after 7. A capped key's probe state
 * (decode-recovery.ts) goes with its cap.
 */
const DECODE_LIMITS_KEY = 'youtube_player_decode_caps'

const decodeHeightSchema = v.pipe(v.number(), v.minValue(LOWEST_DECODE_HEIGHT))

const decodeCapSchema = v.object({
	key: v.string(),
	height: decodeHeightSchema,
	savedAt: v.number(),
})

const decodeStrikeSchema = v.object({
	key: v.string(),
	height: decodeHeightSchema,
	load: v.string(),
	struckAt: v.number(),
})

const probeStateSchema = v.object({
	key: v.string(),
	smoothMs: v.pipe(v.number(), v.minValue(0)),
	failures: v.pipe(v.number(), v.integer(), v.minValue(0)),
	failedAt: v.number(),
})

const decodeLimitsSchema = v.object({
	caps: v.array(decodeCapSchema),
	strikes: v.array(decodeStrikeSchema),
	// Limits stored before probes were kept have none.
	probes: v.optional(v.array(probeStateSchema), []),
})

const NO_DECODE_LIMITS: DecodeLimits = { caps: [], strikes: [], probes: [] }

/** The caps and strikes that haven't expired; none when nothing valid is stored. */
export function readDecodeLimits(now = Date.now()): DecodeLimits {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(DECODE_LIMITS_KEY) ?? 'null')
		const saved = v.safeParse(decodeLimitsSchema, stored)

		return saved.success ? currentDecodeLimits(saved.output, now) : NO_DECODE_LIMITS
	} catch {
		return NO_DECODE_LIMITS
	}
}

export function writeDecodeLimits(limits: DecodeLimits): void {
	try {
		localStorage.setItem(DECODE_LIMITS_KEY, JSON.stringify(limits))
	} catch {
		// Storage is only a convenience.
	}
}

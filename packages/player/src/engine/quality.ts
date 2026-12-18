// Kept apart from the engine so components can use it without pulling Shaka into their bundle.

/**
 * One quality choice, named as YouTube names it: `height` is the nominal height of "1080p" (see
 * `nominalHeight`), `fps` the rounded frame rate (null when the manifest doesn't say).
 */
export interface QualitySelection {
	height: number
	fps: number | null
}

export interface QualityLevel extends QualitySelection {
	active: boolean
}

/** Shaka's `abr.restrictions` heights, in its terms: the short side of a frame. */
export interface HeightRestrictions {
	minHeight: number
	maxHeight: number
}

/** The part of a Shaka variant track the quality list reads. */
export interface VideoTrack {
	width: number | null
	height: number | null
	frameRate: number | null
	active: boolean
}

/** YouTube's ladder: each nominal height with the width of a 16:9 frame at that height. */
const LADDER = [
	[144, 256],
	[240, 426],
	[360, 640],
	[480, 854],
	[720, 1280],
	[1080, 1920],
	[1440, 2560],
	[2160, 3840],
	[4320, 7680],
] as const

/** Below this, a frame rate is left out of the label, as YouTube does ("1080p", "1080p60"). */
const PLAIN_FPS = 30

export function sameQuality(a: QualitySelection, b: QualitySelection): boolean {
	return a.height === b.height && a.fps === b.fps
}

/**
 * The height YouTube names a frame by. A widescreen film is named by its width and a portrait video
 * by its short side, so the pixel height mislabels both: YouTube's `qualityLabel` (checked
 * 2026-11-14) calls 2048x858 and 1920x804 "1080p", 1080x1920 "1080p" and 608x1080 "480p". A frame
 * is named by the highest step it reaches in either dimension.
 */
export function nominalHeight(width: number | null, height: number): number {
	const long = Math.max(width ?? 0, height)
	const short = width === null ? height : Math.min(width, height)

	const step = LADDER.findLast(
		([stepHeight, stepWidth]) => long >= stepWidth || short >= stepHeight,
	)

	return step?.[0] ?? short
}

/** The ladder step below a nominal height (720 for 1080p), or null at 144p and below. */
export function rungBelow(height: number): number | null {
	return LADDER.findLast(([stepHeight]) => stepHeight < height)?.[0] ?? null
}

/** The quality a track plays at; null when the manifest has no video height for it. */
export function trackQuality(track: Omit<VideoTrack, 'active'>): QualitySelection | null {
	if (track.height === null || track.height === 0) {
		return null
	}

	return {
		height: nominalHeight(track.width, track.height),
		fps: track.frameRate === null || track.frameRate === 0 ? null : Math.round(track.frameRate),
	}
}

export function qualityLabel({ height, fps }: QualitySelection): string {
	return `${height}p${fps !== null && fps > PLAIN_FPS ? fps : ''}`
}

const QUALITY_BADGES = new Map([
	[1080, 'HD'],
	[1440, '2K'],
	[2160, '4K'],
])

/** Badge label ("HD", "2K", "4K") for a video height or a `{n}p` preference; null below HD. */
// oxlint-disable-next-line eslint/func-style
export const qualityBadge = (height: number | string | null): string | null =>
	// oxlint-disable-next-line unicorn/prefer-number-coercion, anti-slop/no-runtime-typeof
	QUALITY_BADGES.get(typeof height === 'string' ? Number.parseInt(height, 10) : (height ?? 0)) ??
	null

/**
 * The quality menu's levels, ascending: one per nominal height at its highest frame rate, as
 * YouTube lists them (a 60 fps video's 720p30 compatibility stream is not a separate choice).
 * Levels below `minimum` are left out unless nothing reaches it, so the list is never empty
 * while the video has heights.
 */
export function qualityLevels(tracks: readonly VideoTrack[], minimum: number): QualityLevel[] {
	const levels = new Map<number, QualityLevel>()

	for (const track of tracks) {
		const quality = trackQuality(track)

		if (quality === null) {
			continue
		}

		const level = levels.get(quality.height)

		if (level === undefined || (quality.fps ?? 0) > (level.fps ?? 0)) {
			levels.set(quality.height, { ...quality, active: track.active || (level?.active ?? false) })
		} else {
			level.active ||= track.active
		}
	}

	const sorted = [...levels.values()].toSorted((a, b) => a.height - b.height)
	const offered = sorted.filter(({ height }) => height >= minimum)

	return offered.length > 0 ? offered : sorted
}

/** A video Representation as an MPD declares it, before Shaka has tracks. */
export interface MpdFrame extends Omit<VideoTrack, 'active'> {
	videoCodec: string | null
}

/**
 * The frames an MPD's Representations declare: size, frame rate and codec. A Representation
 * without its own `codecs` or `frameRate` has its AdaptationSet's: youtubei.js's `toDash` moves
 * attributes every Representation shares up to the set. Shaka picks its first variant while it
 * parses the manifest, before any event carries tracks, so restrictions are mapped from these first.
 */
export function mpdFrameSizes(mpd: string): MpdFrame[] {
	const sets = mpd.matchAll(/<AdaptationSet\b(?<set>[^>]*)>(?<body>.*?)<\/AdaptationSet>/gsu)

	return [...sets].flatMap(({ groups }) => {
		const set = mpdAttributes(groups?.set ?? '')

		return [...(groups?.body ?? '').matchAll(/<Representation\b[^>]*>/gu)].flatMap(([tag]) => {
			const representation = mpdAttributes(tag)
			const width = representation.get('width')
			const height = representation.get('height')

			if (width === undefined || height === undefined) {
				return []
			}

			return [
				{
					width: Number(width),
					height: Number(height),
					frameRate: mpdFrameRate(representation.get('frameRate') ?? set.get('frameRate')),
					videoCodec: representation.get('codecs') ?? set.get('codecs') ?? null,
				},
			]
		})
	})
}

/** An MPD tag's attributes by name. */
function mpdAttributes(tag: string): Map<string, string> {
	return new Map(
		[...tag.matchAll(/\s(?<name>[\w:]+)="(?<value>[^"]*)"/gu)].map(({ groups }) => [
			groups?.name ?? '',
			groups?.value ?? '',
		]),
	)
}

/** An MPD `frameRate`: a number or a fraction (`30000/1001`); null when absent or malformed. */
function mpdFrameRate(value: string | undefined): number | null {
	const [numerator, denominator = '1'] = value?.split('/') ?? []
	const rate = Number(numerator) / Number(denominator)

	return Number.isFinite(rate) && rate > 0 ? rate : null
}

/**
 * The nominal height a preference names: `1080p` is 1080, `auto` and `max` none (Infinity).
 * Unknown values read as none, so a bad preference never strands playback.
 */
export function preferenceHeight(preference: string): number {
	const height = /^(?<height>\d+)p$/u.exec(preference)?.groups?.height

	return height === undefined ? Infinity : Number(height)
}

/**
 * Shaka's ABR restrictions for a range of nominal heights. Shaka compares a frame's short side
 * (it swaps a portrait frame), which for a widescreen film is far below its nominal height, so the
 * range is mapped through the tracks: `maxHeight` is the largest short side named `ceiling` or
 * less, `minHeight` the smallest named `floor` or more. Without tracks, the nominal heights stand.
 * A floor above every track relaxes to 0, and a ceiling below every track keeps the lowest one.
 */
export function abrRestrictions(
	tracks: readonly Omit<VideoTrack, 'active'>[],
	{ floor, ceiling }: { floor: number; ceiling: number },
): HeightRestrictions {
	const shorts = tracks.flatMap(({ width, height }) =>
		height === null || height === 0 ? [] : [width === null ? height : Math.min(width, height)],
	)

	if (shorts.length === 0) {
		return { minHeight: floor, maxHeight: Math.max(floor, ceiling) }
	}

	const named = tracks.flatMap(({ width, height }) =>
		height === null || height === 0 ? [] : [nominalHeight(width, height)],
	)

	const aboveFloor = shorts.filter((_, index) => (named[index] ?? 0) >= floor)
	const belowCeiling = shorts.filter((_, index) => (named[index] ?? 0) <= ceiling)
	const minHeight = aboveFloor.length > 0 ? Math.min(...aboveFloor) : 0

	const maxHeight = belowCeiling.length > 0 ? Math.max(...belowCeiling) : Math.min(...shorts)

	// When the floor and the ceiling conflict, the floor wins: ABR must always have a track.
	return { minHeight, maxHeight: Math.max(minHeight, maxHeight) }
}

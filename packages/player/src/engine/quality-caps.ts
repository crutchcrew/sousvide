/*
 * Auto's ceilings for quality nobody can see. Every media byte goes through our server, so a hidden
 * tab, an autoplayed video nobody has touched or a small player costs bandwidth for nothing. YouTube's
 * web player caps Auto for the same reasons. Kept apart from the
 * engine, without Shaka, so the rules have a spec.
 */
import { nominalHeight, preferenceHeight, trackQuality, type VideoTrack } from './quality'

/** After the page has been hidden this long, Auto stays at or below `HIDDEN_CEILING`. */
export const HIDDEN_AFTER_MS = 60_000

/** YouTube's cap for a background tab with the user idle for over 60 s. */
export const HIDDEN_CEILING = 360

/** YouTube's cap for an autoplayed next video until the user acts (`html5_autonav_quality_cap`). */
export const AUTOPLAYED_CEILING = 720

/** The size cap never goes below this: YouTube reports a viewport of at least 854x480. */
export const SIZE_CEILING_FLOOR = 480

/** A frame's or an element's size in pixels. */
export interface Size {
	width: number
	height: number
}

/** The frames a video's tracks declare, as `abrRestrictions` reads them. */
export type Frame = Omit<VideoTrack, 'active'>

/** YouTube's ladder as 16:9 frames: the stand-in for a video whose tracks aren't known yet. */
const WIDESCREEN_FRAMES: Size[] = [
	{ width: 256, height: 144 },
	{ width: 426, height: 240 },
	{ width: 640, height: 360 },
	{ width: 854, height: 480 },
	{ width: 1280, height: 720 },
	{ width: 1920, height: 1080 },
	{ width: 2560, height: 1440 },
	{ width: 3840, height: 2160 },
	{ width: 7680, height: 4320 },
]

/** What the page knows about who can see the picture. */
export interface Viewing {
	/** The page has been hidden for `HIDDEN_AFTER_MS`. */
	hiddenLong: boolean
	/** The video started by itself (a queue or autoplay advance) and nobody has acted since. */
	autoplayed: boolean
	/** The video element's size in device pixels; null before it is measured. */
	element: Size | null
	/**
	 * The picture shows somewhere the page can't measure or see: picture-in-picture, AirPlay, a cast
	 * or WebKit's native fullscreen. The page's visibility, size and input then say nothing about it.
	 */
	elsewhere: boolean
}

/**
 * The size cap: the nominal height of the smallest frame that covers the picture's box in the
 * element, never below 480p (`frames` are the video's tracks; 16:9 rungs stand in before they are
 * known). The picture keeps its own aspect, so its box is the frame scaled to fit the element, and a
 * frame covers that box once it reaches the element's width or its height. A 2.39:1 film in a
 * 1920x662 element needs 1920x804 (1080p) to fill the width, where the short side alone said 720p.
 */
export function sizeCeiling(element: Size, frames: readonly Frame[]): number {
	const known = frames.flatMap(({ width, height }) =>
		width === null || width === 0 || height === null || height === 0 ? [] : [{ width, height }],
	)

	const smallest = (known.length > 0 ? known : WIDESCREEN_FRAMES)
		.filter(({ width, height }) => width >= element.width || height >= element.height)
		.toSorted((a, b) => a.width * a.height - b.width * b.height)
		.at(0)

	return Math.max(
		SIZE_CEILING_FLOOR,
		smallest === undefined ? Infinity : nominalHeight(smallest.width, smallest.height),
	)
}

/** The lowest of the caps that apply to `viewing` of a video with `frames`, or Infinity when none does. */
export function viewingCeiling(
	{ hiddenLong, autoplayed, element, elsewhere }: Viewing,
	frames: readonly Frame[],
): number {
	if (elsewhere) {
		return Infinity
	}

	return Math.min(
		hiddenLong ? HIDDEN_CEILING : Infinity,
		autoplayed ? AUTOPLAYED_CEILING : Infinity,
		element === null ? Infinity : sizeCeiling(element, frames),
	)
}

/**
 * Whether the hidden cap bounds Auto. The engine then holds its buffer goal at the base: on a stable
 * connection the cheap 360p would raise it to minutes of media, which the upgrade splice drops once
 * the page shows.
 */
export function hiddenCapApplies({
	manual,
	preference,
	viewing: { hiddenLong, elsewhere },
}: {
	manual: boolean
	preference: string
	viewing: Viewing
}): boolean {
	return hiddenLong && !elsewhere && !manual && preference !== 'max'
}

/** The nominal heights ABR may choose between, before `abrRestrictions` maps them through the tracks. */
export interface QualityBounds {
	floor: number
	ceiling: number
}

/**
 * ABR's range: under Auto the preference, the startup cap, the decode cap and the viewing caps bound
 * it from above (the lowest wins) and the minimum from below. A manual pick and `max` are the
 * viewer's choice, so only the minimum bounds them; `max` pins Auto to the best level.
 */
export function qualityBounds({
	manual,
	preference,
	minimum,
	tracks,
	startupCeiling,
	decodeCeiling,
	viewing,
}: {
	/** A level is picked by hand: ABR is off and the bounds only keep the minimum's levels. */
	manual: boolean
	/** The preference for the current connection: `auto`, `max` or a height such as `1080p`. */
	preference: string
	minimum: number
	/** The tracks Auto may choose: the best of them for `max`, their frames for the size cap. */
	tracks: readonly Frame[]
	startupCeiling: number
	decodeCeiling: number
	viewing: Viewing
}): QualityBounds {
	if (manual) {
		return { floor: minimum, ceiling: Infinity }
	}

	if (preference === 'max') {
		const best = Math.max(0, ...tracks.map((track) => trackQuality(track)?.height ?? 0))

		return { floor: Math.max(minimum, best), ceiling: Infinity }
	}

	return {
		floor: minimum,
		ceiling: Math.min(
			preferenceHeight(preference),
			startupCeiling,
			decodeCeiling,
			viewingCeiling(viewing, tracks),
		),
	}
}

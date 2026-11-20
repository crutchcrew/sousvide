/*
 * Single source of truth for the `01 · Playback` interactive fragment: chapter bounds, default
 * seek positions, chapter gaps, SponsorBlock runs, skip targets and formatting helpers. Imported
 * by both `features.astro` (SSR markup & inline custom properties) and `player-demo.ts` (client
 * state) so Astro, CSS and client behavior stay in lockstep.
 */

export interface SponsorSegment {
	label: string
	startSec: number
	endSec: number
	skipToChapter: number
	skipToSec: number
}

export interface Chapter {
	name: string
	startSec: number
	endSec: number
	seekSec: number
	thumb: string
	sponsor?: SponsorSegment
}

export interface TimelineMarker {
	startSec: number
	endSec: number
}

export const TOTAL_SEC = 20 * 60

export const INITIAL_CHAPTER = 1

export const CHAPTERS: readonly Chapter[] = [
	{
		name: 'Intro',
		startSec: 0,
		endSec: 264,
		seekSec: 228,
		thumb: 'ph-1',
		sponsor: {
			label: 'Skip sponsor',
			startSec: 216,
			endSec: 264,
			skipToChapter: 1,
			skipToSec: 264,
		},
	},
	{
		name: 'Setup',
		startSec: 264,
		endSec: 576,
		seekSec: 420,
		thumb: 'ph-3',
	},
	{
		name: 'Results',
		startSec: 576,
		endSec: 852,
		seekSec: 744,
		thumb: 'ph-4',
		sponsor: {
			label: 'Skip self-promo',
			startSec: 732,
			endSec: 792,
			skipToChapter: 2,
			skipToSec: 792,
		},
	},
	{
		name: 'Wrap-up',
		startSec: 852,
		endSec: TOTAL_SEC,
		seekSec: 1000,
		thumb: 'ph-6',
	},
]

/* Chapter boundaries rendered as gaps across the seek bar (between adjacent chapters). */
export const CHAPTER_GAPS: readonly number[] = CHAPTERS.slice(1).map((chapter) => chapter.startSec)

/* Additional SponsorBlock runs that sit ahead of the playhead without an active skip prompt. */
const EXTRA_MARKERS: readonly TimelineMarker[] = [
	{ startSec: 468, endSec: 540 },
	{ startSec: 1116, endSec: TOTAL_SEC },
]

export const TIMELINE_MARKERS: readonly TimelineMarker[] = [
	...CHAPTERS.flatMap((chapter) =>
		chapter.sponsor
			? [
					{
						startSec: chapter.sponsor.startSec,
						endSec: chapter.sponsor.endSec,
					},
				]
			: [],
	),
	...EXTRA_MARKERS,
].toSorted((a, b) => a.startSec - b.startSec)

export function formatTime(seconds: number): string {
	const mins = Math.floor(seconds / 60)
	const secs = seconds % 60

	return `${mins}:${String(secs).padStart(2, '0')}`
}

export function chapterLabel(index: number, chapter: Chapter): string {
	return `Chapter ${index + 1} · ${chapter.name}`
}

/* Unitless 0–100 share of the full bar, for `--fill` on `.seek` (`bg-watched-fill` / `bg-watched-edge`). */
export function timelineFill(seconds: number): string {
	const pct = Math.max(0, Math.min(100, (seconds / TOTAL_SEC) * 100))

	return String(Math.round(pct * 100) / 100)
}

export function timelinePercent(seconds: number): string {
	return `${timelineFill(seconds)}%`
}

export function activeSponsor(chapter: Chapter, timeSec: number): SponsorSegment | undefined {
	const { sponsor } = chapter

	if (sponsor && timeSec >= sponsor.startSec && timeSec < sponsor.endSec) {
		return sponsor
	}

	return undefined
}

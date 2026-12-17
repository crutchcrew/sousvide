import { currentChapterIndex } from '@sousvide/player/chapters'

import { SPONSORBLOCK_CATEGORY_INFO, type SponsorBlockCategory } from '#/lib/sponsorblock'

export interface LayoutChapter {
	start: number
	title: string
}

export interface LayoutSegment {
	category: SponsorBlockCategory
	start: number
	end: number
}

/** The part of a run that belongs to one segment; the pieces tile their run. */
interface SegmentPiece {
	start: number
	end: number
	category: SponsorBlockCategory
}

export interface SegmentRun {
	start: number
	end: number
	/** Inner boundaries between neighbouring segments, each drawn as a straight cut. */
	joins: number[]
}

export interface SeekBarLayout {
	runs: SegmentRun[]
	/** Every divider time, sorted and at least one snap apart. */
	gaps: number[]
	pieces: SegmentPiece[]
}

/** About 6 px on a 1280 px bar: closer than this, two boundaries read as one, so no sliver is drawn. */
export function snapDistance(duration: number): number {
	return Math.max(1, duration * 0.005)
}

/**
 * Clips segments to the video. A start within one snap of 0 or an end within one snap of the duration
 * moves onto that edge, so a run there draws no sliver piece.
 */
function clip(segments: readonly LayoutSegment[], duration: number, snap: number): LayoutSegment[] {
	return segments
		.flatMap(({ category, start, end }) => {
			const clippedStart = Math.max(start, 0)
			const clippedEnd = Math.min(end, duration)

			const clipped = {
				category,
				start: clippedStart < snap ? 0 : clippedStart,
				end: clippedEnd > duration - snap ? duration : clippedEnd,
			}

			return clipped.start < clipped.end ? [clipped] : []
		})
		.toSorted((a, b) => a.start - b.start)
}

/**
 * Segments that overlap or sit within one snap of each other become one run cut into pieces. A join
 * sits where the next segment starts, or at the end of the earlier one when they overlap, so the
 * earlier segment keeps its full length.
 */
function buildRuns(segments: readonly LayoutSegment[], snap: number) {
	const runs: SegmentRun[] = []
	const pieces: SegmentPiece[] = []

	for (const { category, start, end } of segments) {
		const run = runs.at(-1)
		const piece = pieces.at(-1)

		if (run && piece && start <= run.end + snap) {
			const join = Math.max(start, piece.end)

			// A segment inside the previous one adds nothing to draw or to name.
			if (join < end) {
				// A gap of less than a snap belongs to the earlier piece, so hovering it still names a segment.
				piece.end = join
				run.joins.push(join)
				run.end = end
				pieces.push({ start: join, end, category })
			}
		} else {
			runs.push({ start, end, joins: [] })
			pieces.push({ start, end, category })
		}
	}

	return { runs, pieces }
}

/**
 * Lays segments out as chapters of the seek bar. A native chapter boundary that a run covers, or
 * that lies within one snap of a run's edge, is dropped: the run's edge replaces it.
 */
export function layoutSeekBar({
	duration,
	chapters,
	segments,
}: {
	duration: number
	chapters: readonly LayoutChapter[]
	segments: readonly LayoutSegment[]
}): SeekBarLayout {
	const snap = snapDistance(duration)
	const { runs, pieces } = buildRuns(clip(segments, duration, snap), snap)

	const natives = chapters
		.slice(1)
		.map(({ start }) => start)
		.filter((start) => !runs.some((run) => start >= run.start - snap && start <= run.end + snap))

	const gaps = [...natives, ...runs.flatMap(({ start, end, joins }) => [start, end, ...joins])]
		.filter((time) => time >= snap && time <= duration - snap)
		.toSorted((a, b) => a - b)
		.reduce<number[]>((kept, time) => {
			const last = kept.at(-1)

			if (last === undefined || time - last >= snap) {
				kept.push(time)
			}

			return kept
		}, [])

	return { runs, gaps, pieces }
}

/** What the hover pill names: the category of the segment piece under `time`, else the native chapter. */
export function pieceTitle(
	layout: SeekBarLayout,
	chapters: readonly LayoutChapter[],
	time: number,
): string | undefined {
	const piece = layout.pieces.find(({ start, end }) => time >= start && time < end)

	return piece
		? SPONSORBLOCK_CATEGORY_INFO[piece.category].label
		: chapters[currentChapterIndex(chapters, time)]?.title
}

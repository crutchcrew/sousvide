import { invariant } from '@crutchcrew/invariant'

import type { TranscriptCue, TranscriptTrack } from '../transcript'

/*
 * Captions over the video, as the native client draws them (sousvide-swift, `CaptionsModel`). The
 * cues come from the instance's transcript route rather than a text track of the media engine, so
 * they are the same on every protocol and the page decides where they are drawn.
 */

/** Overlapping cues (YouTube's automatic captions roll) show the newest lines, at most this many. */
export const MAX_LINES = 2

/** A rectangle in CSS px. A caption block is relative to the picture's top-left corner. */
export interface Box {
	left: number
	top: number
	width: number
	height: number
}

export type CaptionColumn = 'left' | 'center' | 'right'

export type CaptionRow = 'top' | 'middle' | 'bottom'

/**
 * The block's position as percentages of the picture. Edge anchors measure the gap between the
 * matching picture and block edges. Center and middle anchors measure the block's center from the
 * picture's left and top edges, respectively.
 */
export interface CaptionAnchor {
	column: CaptionColumn
	row: CaptionRow
	x: number
	y: number
}

/** Bottom center, where captions sit before the viewer moves them. */
export const DEFAULT_CAPTION_ANCHOR: CaptionAnchor = {
	column: 'center',
	row: 'bottom',
	x: 50,
	y: 0,
}

/** The text sizes offered, in percent of the default one. */
export const CAPTION_SIZES = [50, 75, 100, 125, 150, 175, 200] as const

export const CAPTION_COLORS = ['white', 'yellow', 'cyan'] as const

/** The background opacities offered, in percent. */
export const CAPTION_BACKGROUNDS = [0, 25, 50, 75, 100] as const

/** How the viewer wants captions drawn. */
export interface CaptionStyle {
	size: (typeof CAPTION_SIZES)[number]
	color: (typeof CAPTION_COLORS)[number]
	background: (typeof CAPTION_BACKGROUNDS)[number]
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = { size: 100, color: 'white', background: 75 }

/** The distance in CSS px a press must travel to start dragging. */
export const CAPTION_DRAG_THRESHOLD = 4

/** The largest box of this aspect ratio that fits the video area, centered within it. */
export function pictureBox(width: number, height: number, ratio: number): Box | null {
	if ([width, height, ratio].some((value) => !Number.isFinite(value) || value <= 0)) {
		return null
	}

	if (width / height > ratio) {
		const pictureWidth = height * ratio

		return { left: (width - pictureWidth) / 2, top: 0, width: pictureWidth, height }
	}

	const pictureHeight = width / ratio

	return { left: 0, top: (height - pictureHeight) / 2, width, height: pictureHeight }
}

/** Moves the block just far enough to fit, pinning oversized blocks to the start of the axis. */
export function clampBox(block: Box, picture: Pick<Box, 'width' | 'height'>): Box {
	return {
		...block,
		left: Math.min(Math.max(block.left, 0), Math.max(0, picture.width - block.width)),
		top: Math.min(Math.max(block.top, 0), Math.max(0, picture.height - block.height)),
	}
}

/** The cell of the picture's 3×3 grid containing the clamped block's center picks its anchor. */
export function anchorFor(block: Box, picture: Pick<Box, 'width' | 'height'>): CaptionAnchor {
	const centerX = block.left + block.width / 2
	const centerY = block.top + block.height / 2
	let column: CaptionColumn = 'center'
	let row: CaptionRow = 'middle'
	let x = centerX
	let y = centerY

	if (centerX < picture.width / 3) {
		column = 'left'
		x = block.left
	} else if (centerX > (2 * picture.width) / 3) {
		column = 'right'
		x = picture.width - block.left - block.width
	}

	if (centerY < picture.height / 3) {
		row = 'top'
		y = block.top
	} else if (centerY > (2 * picture.height) / 3) {
		row = 'bottom'
		y = picture.height - block.top - block.height
	}

	return { column, row, x: (x / picture.width) * 100, y: (y / picture.height) * 100 }
}

/** The inline CSS that positions the block and gives changing cues room to grow. */
export interface CaptionPlacement {
	left: string | undefined
	right: string | undefined
	top: string | undefined
	bottom: string | undefined
	translate: string
	maxWidth: string
	alignItems: 'flex-start' | 'center' | 'flex-end'
}

export function captionPlacement({ column, row, x, y }: CaptionAnchor): CaptionPlacement {
	const centered = column === 'center'
	const bottom = row === 'bottom'
	const alignItems = { left: 'flex-start', center: 'center', right: 'flex-end' } as const

	return {
		left: column === 'right' ? undefined : `${x}%`,
		right: column === 'right' ? `${x}%` : undefined,
		top: bottom ? undefined : `${y}%`,
		bottom: bottom ? `max(${y}%, var(--caption-floor))` : undefined,
		translate: `${centered ? '-50%' : '0'} ${row === 'middle' ? '-50%' : '0'}`,
		maxWidth: centered
			? `min(calc(100% - 2 * var(--caption-gutter)), ${2 * Math.min(x, 100 - x)}%)`
			: `calc(${100 - x}% - var(--caption-gutter))`,
		alignItems: alignItems[column],
	}
}

/** What is selected and what it shows; `track` null is Off. `cues` stay empty while a track loads. */
export interface CaptionState {
	track: TranscriptTrack | null
	cues: TranscriptCue[]
}

/** A stretch of the video, in seconds, and the lines on screen through it. */
export interface CaptionSpan {
	start: number
	end: number
	lines: string[]
}

/** The track's name, with "(auto-generated)" added when YouTube's name does not say so. */
export function trackLabel({ name, kind }: TranscriptTrack): string {
	return kind === 'asr' && !name.toLowerCase().includes('auto-generated')
		? `${name} (auto-generated)`
		: name
}

/** The lines on screen at `seconds`: the cues running then, the newest `MAX_LINES` of them. */
export function linesAt(cues: readonly TranscriptCue[], seconds: number): string[] {
	const ms = seconds * 1000

	return cues
		.filter((cue) => cue.startMs <= ms && ms < cue.startMs + cue.durationMs)
		.slice(-MAX_LINES)
		.map((cue) => cue.text)
}

/**
 * `cues` (in start order, as the transcript route answers them) as stretches that never overlap,
 * each with the lines `linesAt` gives through it. A browser that draws a text track shows every
 * overlapping cue and puts the newest on top; one cue per stretch keeps the order and the limit.
 */
export function captionSpans(cues: readonly TranscriptCue[]): CaptionSpan[] {
	const edges = [...new Set(cues.flatMap((cue) => [cue.startMs, cue.startMs + cue.durationMs]))]
	const spans: CaptionSpan[] = []
	let running: TranscriptCue[] = []
	let next = 0

	edges.sort((a, b) => a - b)

	for (const [index, start] of edges.slice(0, -1).entries()) {
		while (next < cues.length && cues[next].startMs <= start) {
			running.push(cues[next])
			next += 1
		}

		running = running.filter((cue) => start < cue.startMs + cue.durationMs)

		if (running.length > 0) {
			spans.push({
				start: start / 1000,
				end: edges[index + 1] / 1000,
				lines: running.slice(-MAX_LINES).map((cue) => cue.text),
			})
		}
	}

	return spans
}

/**
 * Selects a caption track, or none. The returned function publishes the selection at once with no
 * cues, then the cues once `load` answers. A newer selection wins over a slower older one, whose
 * answer or failure is dropped; a failed load of the current selection turns captions off again.
 */
export function captionSelector(
	load: (track: TranscriptTrack) => Promise<TranscriptCue[]>,
	publish: (state: CaptionState) => void,
): (track: TranscriptTrack | null) => Promise<void> {
	let generation = 0

	return async (track) => {
		generation += 1
		const current = generation

		publish({ track, cues: [] })

		if (track === null) {
			return
		}

		try {
			const cues = await load(track)

			if (current === generation) {
				publish({ track, cues })
			}
		} catch (error) {
			invariant.error('[player] captions failed to load', error)

			if (current === generation) {
				publish({ track: null, cues: [] })
			}
		}
	}
}

import { invariant } from '@crutchcrew/invariant'

import type { TranscriptCue, TranscriptTrack } from '#/lib/transcript'

/*
 * Captions over the video, as the native client draws them (sousvide-swift, `CaptionsModel`). The
 * cues come from the instance's transcript route rather than a text track of the media engine, so
 * they are the same on every protocol and the page decides where they are drawn.
 */

/** Overlapping cues (YouTube's automatic captions roll) show the newest lines, at most this many. */
export const MAX_LINES = 2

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

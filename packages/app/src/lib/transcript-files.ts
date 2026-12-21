import type { TranscriptCue, TranscriptTrack } from '@sousvide/player/transcript'

/** The files the transcript dialog saves: WebVTT, SubRip and plain text. */
export type TranscriptFormat = 'vtt' | 'srt' | 'txt'

/* How long the last cue shows when the track gives it no duration. */
const FALLBACK_DURATION_MS = 2000

/*
 * Each cue's end. Auto-generated captions roll, so a cue often lasts past the start of the next one;
 * cutting it at the next later start keeps a player from showing two lines at once. A cue with no
 * duration runs to that start, or for a short while when it is the last one, so it still shows.
 */
function ends(cues: readonly TranscriptCue[]): number[] {
	return cues.map(({ startMs, durationMs }, index) => {
		const next = cues.slice(index + 1).find((cue) => cue.startMs > startMs)?.startMs
		const end = durationMs > 0 ? startMs + durationMs : (next ?? startMs + FALLBACK_DURATION_MS)

		return next === undefined ? end : Math.min(end, next)
	})
}

function pad(value: number, length = 2): string {
	return `${value}`.padStart(length, '0')
}

/** `01:02:03.004`, with `separator` before the milliseconds (`,` in SubRip). */
function timestamp(ms: number, separator: '.' | ','): string {
	const total = Math.max(0, Math.round(ms))
	const hours = Math.floor(total / 3_600_000)
	const minutes = Math.floor(total / 60_000) % 60
	const seconds = Math.floor(total / 1000) % 60

	return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(total % 1000, 3)}`
}

/* In WebVTT cue text `<` opens a tag and `&` an entity, and `-->` may not appear at all. */
function escapeVtt(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function toWebVtt(cues: readonly TranscriptCue[]): string {
	const end = ends(cues)

	const blocks = cues.map(
		(cue, index) =>
			`${timestamp(cue.startMs, '.')} --> ${timestamp(end[index] ?? cue.startMs, '.')}\n${escapeVtt(cue.text)}\n`,
	)

	return ['WEBVTT\n', ...blocks].join('\n')
}

function toSrt(cues: readonly TranscriptCue[]): string {
	const end = ends(cues)

	return cues
		.map(
			(cue, index) =>
				`${index + 1}\n${timestamp(cue.startMs, ',')} --> ${timestamp(end[index] ?? cue.startMs, ',')}\n${cue.text}\n`,
		)
		.join('\n')
}

function toPlainText(cues: readonly TranscriptCue[]): string {
	return cues.map((cue) => `${cue.text}\n`).join('')
}

const WRITERS: Record<TranscriptFormat, (cues: readonly TranscriptCue[]) => string> = {
	vtt: toWebVtt,
	srt: toSrt,
	txt: toPlainText,
}

/** The body of a transcript file in `format`. */
export function transcriptFile(cues: readonly TranscriptCue[], format: TranscriptFormat): string {
	return WRITERS[format](cues)
}

/**
 * The name to save a transcript under: `<title> [<language>].<format>`, the video id when there is
 * no title. Characters that file systems reject become spaces.
 */
export function transcriptFileName({
	title,
	videoId,
	track,
	format,
}: {
	title: string | null
	videoId: string
	track: TranscriptTrack
	format: TranscriptFormat
}): string {
	const base =
		(title ?? '')
			// oxlint-disable-next-line eslint/no-control-regex -- control characters are what file systems reject
			.replaceAll(/[\\/:*?"<>|\u0000-\u001F]+/gu, ' ')
			.replaceAll(/\s+/gu, ' ')
			.trim()
			.slice(0, 120) || videoId

	const language =
		track.kind === 'asr' ? `${track.languageCode}, auto-generated` : track.languageCode

	return `${base} [${language}].${format}`
}

import * as v from 'valibot'

import { ticketHeaders } from './playback-ticket'

/** One line of a transcript. Times are milliseconds from the start of the video. */
export interface TranscriptCue {
	startMs: number
	durationMs: number
	text: string
}

/** A caption track as the transcript dialog lists it. */
export interface TranscriptTrack {
	languageCode: string
	name: string
	/** `asr` for speech recognition (auto-generated) captions, empty for manual ones. */
	kind: string
}

export interface TranscriptResponse {
	tracks: TranscriptTrack[]
	track: TranscriptTrack
	cues: TranscriptCue[]
}

const trackSchema = v.object({ languageCode: v.string(), name: v.string(), kind: v.string() })

const cueSchema = v.object({ startMs: v.number(), durationMs: v.number(), text: v.string() })

const transcriptResponse = v.object({
	tracks: v.array(trackSchema),
	track: trackSchema,
	cues: v.array(cueSchema),
})

/**
 * `GET /api/watch/<id>/transcript`: the video's caption tracks and the cues of `track`. Rejects when
 * the route does not answer 200: 404 without captions or without that language, 503 while YouTube
 * rate limits.
 */
export async function fetchTranscript(
	videoId: string,
	track: TranscriptTrack,
): Promise<TranscriptResponse> {
	const query = new URLSearchParams({ lang: track.languageCode })

	if (track.kind === 'asr') {
		query.set('kind', 'asr')
	}

	const reply = await fetch(`/api/watch/${encodeURIComponent(videoId)}/transcript?${query}`, {
		headers: ticketHeaders(),
	})

	if (!reply.ok) {
		throw new Error(`The transcript route answered ${reply.status}`)
	}

	return v.parse(transcriptResponse, await reply.json())
}

const segment = v.object({ utf8: v.optional(v.string(), '') })

const event = v.object({
	tStartMs: v.optional(v.number(), 0),
	dDurationMs: v.optional(v.number(), 0),
	aAppend: v.optional(v.number()),
	segs: v.optional(v.array(segment)),
})

const json3 = v.object({ events: v.array(v.unknown()) })

/**
 * The cues of a YouTube `fmt=json3` caption body. Window and `aAppend` (newline) events carry no
 * text of their own and are skipped, as are cues that are empty after whitespace is collapsed.
 * A body of another shape yields no cues, so the caller sees an empty transcript either way.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This is the parser for an upstream body.
export function parseJson3(body: unknown): TranscriptCue[] {
	const document = v.safeParse(json3, body)

	if (!document.success) {
		return []
	}

	const cues: TranscriptCue[] = []

	for (const candidate of document.output.events) {
		const parsed = v.safeParse(event, candidate)

		if (!parsed.success || parsed.output.aAppend === 1 || parsed.output.segs === undefined) {
			continue
		}

		const text = parsed.output.segs
			.map((seg) => seg.utf8)
			.join('')
			.replaceAll(/\s+/gu, ' ')
			.trim()

		if (text !== '') {
			cues.push({
				startMs: parsed.output.tStartMs,
				durationMs: parsed.output.dDurationMs,
				text,
			})
		}
	}

	return cues
}

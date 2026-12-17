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

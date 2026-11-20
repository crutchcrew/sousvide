/*
 * The SponsorBlock prompt engine: given the prepared segments, the playhead and a little per-load state,
 * decide what the player offers. Pure: the player adapter feeds it events and applies the answer, so every
 * rule here can be tested without a video element.
 *
 * Rules, in short:
 * - Nothing happens on its own. Inside a skip segment the viewer may skip it with the button (or a forward
 *   seek), and inside a mute segment mute it; a seek that lands inside one offers the same.
 * - Skipping from a segment goes past the run of adjacent skippable segments as one.
 * - A mute the viewer chose restores on exit, unless they changed the sound meanwhile.
 */

import { skipTarget, type PreparedSegment } from './sponsorblock-segments'

/** The highlight button shows while the playhead is in the first part of the video (seconds). */
const HIGHLIGHT_WINDOW_SECONDS = 10

/** And only while the highlight is at least this far ahead (seconds). */
const HIGHLIGHT_MIN_AHEAD_SECONDS = 1

interface MuteSession {
	/** The segment the viewer chose to mute from the prompt. */
	id: string
	/** The sound as the viewer left it, restored on exit. */
	wasMuted: boolean
	volume: number
	/** The viewer changed mute or volume while inside, so exit leaves it alone. */
	changed: boolean
}

export interface SkipState {
	mute: MuteSession | null
}

export const INITIAL_SKIP_STATE: SkipState = { mute: null }

export interface SkipInput {
	time: number
	duration: number
	segments: readonly PreparedSegment[]
	muted: boolean
	volume: number
	state: SkipState
}

export interface SkipResult {
	state: SkipState
	/** The segment the viewer is inside and may skip or mute, with where skipping lands. */
	prompt: { segment: PreparedSegment; to: number } | null
	/** The highlight the viewer may jump to. */
	highlight: PreparedSegment | null
	/** Set the player's muted state to this; null leaves it alone. */
	mute: boolean | null
}

function isSkippable(segment: PreparedSegment): boolean {
	return segment.action === 'skip' && segment.button
}

/** A mute segment the viewer may choose to mute, until they do. */
function isMutable(segment: PreparedSegment, session: MuteSession | null): boolean {
	return segment.action === 'mute' && segment.button && segment.id !== session?.id
}

function contains(segment: PreparedSegment, time: number): boolean {
	return time >= segment.start && time < segment.end
}

interface MuteStep {
	session: MuteSession | null
	/** Set the player's muted state to this; null leaves it alone. */
	mute: boolean | null
}

/** Restore the sound on exit from a mute the viewer chose, and keep hands off once they touched it. */
function evaluateMute(
	{ segments, time, muted, volume }: SkipInput,
	session: MuteSession | null,
): MuteStep {
	if (!session) {
		return { session: null, mute: null }
	}

	const active = segments.some(
		(segment) => segment.action === 'mute' && segment.id === session.id && contains(segment, time),
	)

	if (active) {
		const changed = session.changed || !muted || volume !== session.volume

		return { session: { ...session, changed }, mute: null }
	}

	return {
		session: null,
		mute: session.changed || session.wasMuted === muted ? null : session.wasMuted,
	}
}

function highlightAt(segments: readonly PreparedSegment[], time: number): PreparedSegment | null {
	if (time >= HIGHLIGHT_WINDOW_SECONDS) {
		return null
	}

	return (
		segments.find(
			(segment) =>
				segment.action === 'poi' &&
				segment.button &&
				segment.start - time >= HIGHLIGHT_MIN_AHEAD_SECONDS,
		) ?? null
	)
}

/** Where the prompt's button leads: past the chain of skippable segments, or the end of a mute segment. */
function promptTarget({ segments, duration }: SkipInput, segment: PreparedSegment): number {
	return segment.action === 'mute'
		? segment.end
		: skipTarget({ prepared: segments, first: segment, duration, chains: isSkippable }).to
}

/** Evaluates the playhead against the segments: what to offer, and whether to restore the sound. */
export function evaluateSkip(input: SkipInput): SkipResult {
	const { segments, state, time } = input

	const inside = segments.find(
		(segment) =>
			(isSkippable(segment) || isMutable(segment, state.mute)) && contains(segment, time),
	)

	const { session, mute } = evaluateMute(input, state.mute)

	return {
		state: { mute: session },
		prompt: inside ? { segment: inside, to: promptTarget(input, inside) } : null,
		highlight: highlightAt(segments, time),
		mute,
	}
}

interface AcceptedMute {
	state: SkipState
	mute: true
}

/** The viewer chose "Mute …" for a segment: mute now, restore at its end. */
export function acceptMute(
	state: SkipState,
	segment: PreparedSegment,
	sound: { muted: boolean; volume: number },
): AcceptedMute {
	/* Overlapping mute segments share one session: its restore values are the sound before the first one. */
	const session = state.mute ?? {
		wasMuted: sound.muted,
		volume: sound.volume,
		changed: false,
	}

	return { state: { mute: { ...session, id: segment.id } }, mute: true }
}

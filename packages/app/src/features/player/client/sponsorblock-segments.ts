/*
 * Pure helpers over a video's SponsorBlock segments: which ones the viewer's preferences act on,
 * what the seek bar draws, and the labels the player shows. No DOM, so they are cheap to test.
 */

import {
	SPONSORBLOCK_CATEGORY_INFO,
	type SponsorBlockCategory,
	type SponsorBlockPreferences,
	type SponsorBlockSegment,
} from '#/lib/sponsorblock'

/** A segment the player draws or prompts for: valid, inside the video, with at least one choice on. */
export interface PreparedSegment {
	id: string
	category: SponsorBlockCategory
	action: 'skip' | 'mute' | 'poi'
	/** The viewer draws this category on the seek bar. */
	drawn: boolean
	/** The viewer wants the on-video button when playback enters it. */
	button: boolean
	start: number
	end: number
}

/** Segments closer than this are one stretch to skip, so two adjacent sponsors skip as one. */
const CHAIN_GAP_SECONDS = 0.25

/** A skip landing this close to the end goes to the end, so the video ends and autoplay carries on. */
const END_SLACK_SECONDS = 0.5

/** Whether a segment's action is a range the player can skip or mute (not a label or a point). */
function isRange(action: SponsorBlockSegment['action']): action is 'skip' | 'mute' {
	return action === 'skip' || action === 'mute'
}

/**
 * The segments to act on for this viewer and video, in playback order. Drops whole-video labels
 * (`full`), categories with both choices off, empty or reversed ranges and anything starting after the video
 * ends, and clamps the rest to the duration. An unknown duration (a live stream) prepares nothing.
 */
export function prepareSegments(
	segments: readonly SponsorBlockSegment[],
	choices: SponsorBlockPreferences,
	duration: number,
): PreparedSegment[] {
	if (!Number.isFinite(duration) || duration <= 0) {
		return []
	}

	return segments
		.flatMap((segment): PreparedSegment[] => {
			const { segment: drawn, button } = choices[segment.category]
			const { action } = segment

			if ((!drawn && !button) || action === 'full' || segment.start >= duration) {
				return []
			}

			if (isRange(action)) {
				return segment.end > segment.start
					? [
							{
								...segment,
								action,
								drawn,
								button,
								start: Math.max(0, segment.start),
								end: Math.min(segment.end, duration),
							},
						]
					: []
			}

			return segment.category === 'poi_highlight'
				? [
						{
							...segment,
							action,
							drawn,
							button,
							start: Math.max(0, segment.start),
							end: Math.max(0, segment.start),
						},
					]
				: []
		})
		.toSorted((a, b) => a.start - b.start)
}

/** A range or point the seek bar draws, in seconds so it shares the buffered ranges' scale. */
export interface SeekBarMarker {
	id: string
	category: SponsorBlockCategory
	start: number
	end: number
	point: boolean
}

/** The ranges and points of the categories whose Segment checkbox is on. */
export function seekBarMarkers(prepared: readonly PreparedSegment[]): SeekBarMarker[] {
	return prepared.flatMap(({ id, category, action, start, end, drawn }) =>
		drawn ? [{ id, category, start, end, point: action === 'poi' }] : [],
	)
}

export interface SkipJump {
	to: number
	/** Every segment the jump covers, `first` included. */
	ids: string[]
}

/**
 * Where skipping `first` lands: the furthest end of the run of overlapping or adjacent segments that
 * `chains` accepts, moved to the end of the video when that is within half a second of it.
 */
export function skipTarget({
	prepared,
	first,
	duration,
	chains,
}: {
	prepared: readonly PreparedSegment[]
	first: PreparedSegment
	duration: number
	chains: (segment: PreparedSegment) => boolean
}): SkipJump {
	const ids = [first.id]
	let to = first.end

	function continuing(reach: number): PreparedSegment | undefined {
		return prepared.find(
			(segment) =>
				chains(segment) &&
				!ids.includes(segment.id) &&
				segment.start <= reach + CHAIN_GAP_SECONDS &&
				segment.end > reach,
		)
	}

	for (let next = continuing(to); next; next = continuing(to)) {
		ids.push(next.id)
		to = next.end
	}

	return { to: duration - to <= END_SLACK_SECONDS ? duration : to, ids }
}

/**
 * Where a forward seek gesture should jump instead of seeking by the step: the end of the segment the
 * prompt offers to skip. A mute prompt is not a skip, so it leaves the gesture alone (null).
 */
export function forwardSkipTarget(
	prompt: { segment: PreparedSegment; to: number } | null,
): number | null {
	return prompt?.segment.action === 'skip' ? prompt.to : null
}

/** "Skip self-promotion", for the button while inside a segment. */
export function skipButtonText(category: SponsorBlockCategory): string {
	return `Skip ${SPONSORBLOCK_CATEGORY_INFO[category].label.toLowerCase()}`
}

/** "Mute sponsor", for the button while inside a mute segment. */
export function muteButtonText(category: SponsorBlockCategory): string {
	return `Mute ${SPONSORBLOCK_CATEGORY_INFO[category].label.toLowerCase()}`
}

/**
 * The whole-video "exclusive access" label, if the video carries one and the viewer wants its badge. The player
 * shows it as a badge for a few seconds at load.
 */
export function hasExclusiveAccessLabel(
	segments: readonly SponsorBlockSegment[],
	choices: SponsorBlockPreferences,
): boolean {
	return (
		choices.exclusive_access.button &&
		segments.some(({ category, action }) => category === 'exclusive_access' && action === 'full')
	)
}

/** The video's duration in seconds, 0 while unknown (before metadata, or a live stream). */
export function readDuration({ duration }: { duration: number }): number {
	return Number.isFinite(duration) ? duration : 0
}

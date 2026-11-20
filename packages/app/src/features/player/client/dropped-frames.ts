/** A frame count read from `getVideoPlaybackQuality()`, with the size of the frames on screen. */
export interface FrameSample {
	dropped: number
	total: number
	/** `videoHeight` when sampled: frames are only compared at one displayed size. */
	height: number
}

/** Shaka's threshold: dropping this share of frames means decoding can't keep up. */
const DROPPED_FRAMES_RATIO = 0.15

/** Fewer frames than this between samples (a stall, a pause) say nothing about decoding. */
const MIN_FRAMES = 30

/** What two samples say about decoding: fell `behind`, kept up (`smooth`), or nothing (`unknown`). */
export type FrameVerdict = 'behind' | 'smooth' | 'unknown'

/**
 * Whether decoding fell behind between two samples. Unlike Shaka's own check, this blames the size
 * on screen: Shaka charges the drops to the variant it last selected, which with minutes of buffer
 * is not the one playing, so it stepped a 4K film down a level every two seconds to 144p while the
 * 4K frames kept dropping (seen 2026-11-14). Samples at different sizes, or too few frames between
 * them (a stall, a pause), say nothing.
 */
export function frameVerdict(previous: FrameSample, current: FrameSample): FrameVerdict {
	const total = current.total - previous.total

	if (previous.height !== current.height || total < MIN_FRAMES) {
		return 'unknown'
	}

	return (current.dropped - previous.dropped) / total >= DROPPED_FRAMES_RATIO ? 'behind' : 'smooth'
}

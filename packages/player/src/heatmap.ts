/** How often each moment of a video is replayed, as YouTube's "Most replayed" graph shows it. Times are seconds. */
export interface PlayerHeatmap {
	/** What the markers cover, which can be less than the whole video. */
	start: number
	end: number
	/** The range around the highest marker; null when YouTube names none. */
	peak: { start: number; end: number } | null
	/** By start time; each lasts until the next one, the last until `end`. `intensity` is 0 to 1. */
	markers: { start: number; intensity: number }[]
}

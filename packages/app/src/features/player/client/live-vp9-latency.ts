/** Keep a short window so a cold CDN copy can recover once its first byte becomes fast. */
export const LATENCY_SAMPLES = 6

/** VP9 transfer takes ~0.55 of a segment; hold before first-byte wait consumes the rest. */
const HOLD_SHARE = 0.3

/** Release with more headroom than the hold threshold, so jitter does not keep switching codecs. */
const RELEASE_SHARE = 0.15

export function holdLiveVp9(
	held: boolean,
	latencies: readonly number[],
	segmentSecs: number,
): boolean {
	if (latencies.length < 3) {
		return held
	}

	const sorted = latencies.toSorted((a, b) => a - b)
	const middle = Math.floor(sorted.length / 2)

	const median =
		sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]

	if (median > HOLD_SHARE * segmentSecs) {
		return true
	}

	if (median < RELEASE_SHARE * segmentSecs) {
		return false
	}

	return held
}

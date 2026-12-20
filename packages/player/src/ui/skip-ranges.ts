/**
 * A range the player skips, declared with `Player.Skip`: `auto` jumps to its end when playback runs
 * into it, `prompt` leaves the jump to a forward seek (the right arrow, a tap on the right) while the
 * playhead is inside.
 */
export interface SkipRange {
	start: number
	end: number
	mode: 'auto' | 'prompt'
}

function inside(range: SkipRange, time: number): boolean {
	return time >= range.start && time < range.end
}

/** The prompt range the playhead is in, which a forward seek jumps past; null when there is none. */
export function promptSkipAt(skips: readonly SkipRange[], time: number): SkipRange | null {
	return skips.find((range) => range.mode === 'prompt' && inside(range, time)) ?? null
}

/**
 * Where playback that moved from `from` to `to` on its own jumps to: the end of an auto range it ran
 * into, or null. A seek that lands inside a range is the viewer's choice, so only playback that
 * crosses a range's start skips it.
 */
export function autoSkipTarget(
	skips: readonly SkipRange[],
	{ from, to, landedAt }: { from: number; to: number; landedAt?: number },
): number | null {
	const range = skips.find(
		(candidate) =>
			candidate.mode === 'auto' &&
			candidate.start !== landedAt &&
			from <= candidate.start &&
			inside(candidate, to),
	)

	return range?.end ?? null
}

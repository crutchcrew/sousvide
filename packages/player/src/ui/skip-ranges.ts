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

/** An auto range with the run of touching or overlapping ones it belongs to, which is skipped in one jump. */
interface AutoSkip extends SkipRange {
	run: { end: number }
}

// Player.addSkip replaces the list on both registration and removal. Join the ranges of each snapshot
// only once, even when several components mount between time updates.
const autoSkips = new WeakMap<readonly SkipRange[], readonly AutoSkip[]>()

function joinedAutoSkips(skips: readonly SkipRange[]): readonly AutoSkip[] {
	const cached = autoSkips.get(skips)

	if (cached) {
		return cached
	}

	const sorted = skips
		.filter((range) => range.mode === 'auto' && range.start < range.end)
		.toSorted((a, b) => a.start - b.start || b.end - a.end)

	const joined: AutoSkip[] = []

	for (const range of sorted) {
		const run = joined.at(-1)?.run

		if (!run || range.start > run.end) {
			joined.push({ ...range, run: { end: range.end } })
		} else if (range.end > run.end) {
			run.end = range.end
			joined.push({ ...range, run })
		}
		// Otherwise the range is nested in an earlier one, which already decides whether it plays.
	}

	autoSkips.set(skips, joined)

	return joined
}

/**
 * Where playback that moved from `from` to `to` on its own jumps to, or null: the end of the auto range
 * it ran into and of those that touch or overlap it. A seek that lands inside a range is the viewer's
 * choice, so only playback that crosses a range's start skips it.
 */
export function autoSkipTarget(
	skips: readonly SkipRange[],
	{ from, to, landedAt }: { from: number; to: number; landedAt?: number },
): number | null {
	for (const range of joinedAutoSkips(skips)) {
		if (range.start > to) {
			break
		}

		if (range.start !== landedAt && from <= range.start && inside(range, to)) {
			return range.run.end
		}
	}

	return null
}

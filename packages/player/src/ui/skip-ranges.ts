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

// Player.addSkip replaces the list on both registration and removal. Merge each snapshot
// only once, even when several components mount between time updates.
const autoRanges = new WeakMap<readonly SkipRange[], readonly SkipRange[]>()

function mergedAutoSkips(skips: readonly SkipRange[]): readonly SkipRange[] {
	const cached = autoRanges.get(skips)

	if (cached) {
		return cached
	}

	const sorted = skips
		.filter((range) => range.mode === 'auto' && range.start < range.end)
		.toSorted((a, b) => a.start - b.start)

	const merged: SkipRange[] = []

	for (const range of sorted) {
		const last = merged.at(-1)

		if (last && range.start <= last.end) {
			last.end = Math.max(last.end, range.end)
		} else {
			merged.push({ ...range })
		}
	}

	autoRanges.set(skips, merged)

	return merged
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
	for (const range of mergedAutoSkips(skips)) {
		if (range.start > to) {
			break
		}

		if (range.start !== landedAt && from <= range.start && inside(range, to)) {
			return range.end
		}
	}

	return null
}

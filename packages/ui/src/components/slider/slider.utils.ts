/** The native 8 px thumb leaves 4 px of travel inset on each side, which the dots share. */
const inset = 4

interface Geometry {
	/** Pointer x from the control's left edge, in px. */
	x: number
	/** Control width in px. */
	width: number
	min: number
	max: number
	step: number
	/** How many stops are drawn, one per step from `min`. */
	count: number
}

/** The index of the stop whose dot is nearest the pointer, using the dots' own travel geometry. */
export function nearestStop({ x, width, min, max, step, count }: Geometry): number {
	const travel = width - inset * 2

	if (count < 1 || travel <= 0 || max <= min || step <= 0) {
		return 0
	}

	const fraction = Math.min(Math.max((x - inset) / travel, 0), 1)

	return Math.min(Math.max(Math.round((fraction * (max - min)) / step), 0), count - 1)
}

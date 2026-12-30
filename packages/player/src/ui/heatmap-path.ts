import type { PlayerHeatmap } from '../heatmap'

/** The graph's height at the highest and the lowest marker, from the `heatmapMetadata` YouTube sends. */
export const HEATMAP_HEIGHT = 40

const LEAST_HEIGHT = 4

function round(value: number): number {
	return Math.round(value * 100) / 100
}

/**
 * The area under a heatmap as an SVG path: x is a percentage of `duration`, y runs from 0 at the top
 * to `HEATMAP_HEIGHT`. Empty when there is nothing to draw.
 */
export function heatmapPath(
	{ start, end, markers }: Pick<PlayerHeatmap, 'start' | 'end' | 'markers'>,
	duration: number,
): string {
	function x(time: number) {
		return round(Math.min(100, (time / duration) * 100))
	}

	// The curve goes through the middle of each marker.
	const points = markers.map((marker, index) => ({
		x: x((marker.start + (markers[index + 1]?.start ?? end)) / 2),
		y: round((HEATMAP_HEIGHT - LEAST_HEIGHT) * (1 - marker.intensity)),
	}))

	const first = points.at(0)
	const last = points.at(-1)

	if (first === undefined || last === undefined || duration <= 0) {
		return ''
	}

	// Level control points halfway between two markers keep the curve smooth and never past either.
	const curves = points.slice(1).map((point, index) => {
		const from = points[index] ?? first
		const middle = round((from.x + point.x) / 2)

		return `C${middle},${from.y} ${middle},${point.y} ${point.x},${point.y}`
	})

	return [
		`M${x(start)},${HEATMAP_HEIGHT}L${x(start)},${first.y}L${first.x},${first.y}`,
		...curves,
		`L${x(end)},${last.y}L${x(end)},${HEATMAP_HEIGHT}Z`,
	].join('')
}

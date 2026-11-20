/*
 * A slow steam over the footer mark: about 3 % of the mosaic's cells move one step along the character
 * ramp every 500 ms, for 5 s from the first time the mark is on screen, then it freezes (WCAG 2.2.2). It does not run
 * under reduced motion. The grid is the build-time text, so nothing is rasterised here.
 */
const RAMP = ' .:-=+*#%@'

const TICK_MS = 500

const RUN_MS = 5000

const SHARE = 0.03

interface Run {
	shown: number
}

function nudge(grid: string[][]): void {
	const cells = grid.length * grid[0].length

	for (let step = 0; step < cells * SHARE; step += 1) {
		const row = grid[Math.floor(Math.random() * grid.length)]
		const column = Math.floor(Math.random() * row.length)
		const index = RAMP.indexOf(row[column])

		// Edge cells only: the solid core and the empty background stay put.
		if (index >= 2 && index <= 8) {
			row[column] = RAMP.charAt(index + (Math.random() < 0.5 ? -1 : 1))
		}
	}
}

function shimmer(pre: HTMLElement): void {
	const text = pre.firstChild?.textContent

	if (text === null || text === undefined) {
		return
	}

	const grid = text.split('\n').map((line) => line.split(''))
	const run: Run = { shown: 0 }

	const timer = setInterval(() => {
		run.shown += TICK_MS

		if (run.shown > RUN_MS) {
			clearInterval(timer)

			return
		}

		nudge(grid)
		pre.textContent = grid.map((row) => row.join('')).join('\n')
	}, TICK_MS)
}

export function initAsciiShimmer(): void {
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
		return
	}

	// Each mosaic starts the first time it is on screen and runs for 5 s, whether or not it stays visible.
	const observer = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting && entry.target instanceof HTMLElement) {
				observer.unobserve(entry.target)
				shimmer(entry.target)
			}
		}
	})

	for (const pre of document.querySelectorAll<HTMLElement>('[data-ascii]')) {
		observer.observe(pre)
	}
}

import sharp from 'sharp'

/*
 * The footer mark: the logo as a character mosaic, drawn at build time so the page ships text and
 * no script has to rasterise anything. Dense at the top and thinning toward the bottom; the footer
 * fades the rest out.
 */
const MARK =
	'M21.08 0c11.96 0 21.65 15.22 21.65 34s-9.7 34-21.65 34C10.82 68 2.24 56.8 0 41.77l24.35-8.3a2.06 2.06 0 0 0 0-3.9l-23.43-8C4.1 8.94 11.92 0 21.08 0m57.4-.02C90.35-.02 100 15.08 100 33.7s-9.64 33.74-21.53 33.74c-10.2 0-18.73-11.11-20.95-26.03l24.2-8.24a2.04 2.04 0 0 0 0-3.87l-23.28-7.93C61.58 8.85 69.36-.02 78.47-.02'

export const ASCII_RAMP = ' .:-=+*#%@'

/** Supersampling per character cell. */
const SAMPLES = 4

/* A 12 px mono cell is about 7.2 x 14 px, so the rows follow from the mark's 100:68 aspect. */
function rowsFor(columns: number): number {
	return Math.round((columns * 7.2 * 0.68) / 14)
}

function rampIndex(coverage: number): number {
	return coverage <= 0.02 ? 0 : Math.max(1, Math.round(coverage * (ASCII_RAMP.length - 1)))
}

/** The mark as `columns` characters per line. */
export async function asciiMark(columns: number): Promise<string> {
	const rows = rowsFor(columns)
	const width = columns * SAMPLES
	const height = rows * SAMPLES
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 68" preserveAspectRatio="none" width="${width}" height="${height}"><path d="${MARK}"/></svg>`

	const { data } = await sharp(new TextEncoder().encode(svg))
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true })

	const lines: string[] = []

	for (let y = 0; y < rows; y += 1) {
		let line = ''

		for (let x = 0; x < columns; x += 1) {
			let alpha = 0

			for (let dy = 0; dy < SAMPLES; dy += 1) {
				for (let dx = 0; dx < SAMPLES; dx += 1) {
					alpha += data[((y * SAMPLES + dy) * width + (x * SAMPLES + dx)) * 4 + 3] ?? 0
				}
			}

			const coverage = alpha / (SAMPLES * SAMPLES * 255)

			line += ASCII_RAMP[rampIndex(Math.min(1, coverage * (1 - 0.35 * (y / rows))))] ?? ' '
		}

		lines.push(line)
	}

	return lines.join('\n')
}

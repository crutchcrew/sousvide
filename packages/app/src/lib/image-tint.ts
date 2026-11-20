import { dominantColor } from './dominant-color'

/* The sample: a 64x36 cover crop, reached by halving so the browser averages the pixels instead of skipping them. */
const STAGES = [
	{ width: 256, height: 144 },
	{ width: 128, height: 72 },
	{ width: 64, height: 36 },
] as const

type Source = HTMLImageElement | HTMLCanvasElement

function sizeOf(source: Source): { width: number; height: number } {
	return 'naturalWidth' in source
		? { width: source.naturalWidth, height: source.naturalHeight }
		: source
}

/**
 * Draws the whole source, scaled to cover the stage and centred, which is the crop `object-cover` shows
 * in a 16:9 box. No source rectangle is passed: for an image with a `w`-descriptor `srcset`,
 * `naturalWidth` is in CSS pixels while `drawImage` reads real bitmap pixels, so a crop computed from
 * it would sample only the top-left corner of a high-density candidate.
 */
function drawCover(
	context: CanvasRenderingContext2D,
	source: Source,
	stage: (typeof STAGES)[number],
): void {
	const { width, height } = sizeOf(source)
	const scale = Math.max(stage.width / width, stage.height / height)
	const drawnWidth = width * scale
	const drawnHeight = height * scale

	context.drawImage(
		source,
		(stage.width - drawnWidth) / 2,
		(stage.height - drawnHeight) / 2,
		drawnWidth,
		drawnHeight,
	)
}

function stageContext(stage: (typeof STAGES)[number]) {
	const canvas = document.createElement('canvas')
	canvas.width = stage.width
	canvas.height = stage.height
	const context = canvas.getContext('2d', { willReadFrequently: true })

	if (context) {
		context.imageSmoothingQuality = 'high'
	}

	return { canvas, context }
}

/**
 * The most vivid color of a loaded image's visible 16:9 crop, as an `r g b` triplet, or `null` for an
 * image with no color to speak of or one whose pixels the browser won't expose.
 */
export function imageTint(image: HTMLImageElement): string | null {
	if (!image.naturalWidth) {
		return null
	}

	try {
		let source: Source = image
		let last: CanvasRenderingContext2D | null = null

		for (const stage of STAGES) {
			const { canvas, context } = stageContext(stage)

			if (!context) {
				return null
			}

			drawCover(context, source, stage)
			source = canvas
			last = context
		}

		const final = STAGES.at(-1)

		return last && final
			? dominantColor(last.getImageData(0, 0, final.width, final.height).data)
			: null
	} catch {
		return null
	}
}

/**
 * Tints a card from its image: sets `--tint` and `data-tint` for a real sampled color, and clears both
 * otherwise, so the tint recipe never runs without one and the card keeps its neutral backdrop. The
 * sample is remembered per `currentSrc`, so a swap to another candidate (the fallback thumbnail, a
 * denser srcset entry after a zoom) is sampled again.
 */
export function tintCard(card: HTMLElement, image: HTMLImageElement): void {
	if (card.dataset.tintSource === image.currentSrc) {
		return
	}

	card.dataset.tintSource = image.currentSrc
	const color = imageTint(image)

	if (color === null) {
		card.style.removeProperty('--tint')
		delete card.dataset.tint
	} else {
		card.style.setProperty('--tint', color)
		card.dataset.tint = ''
	}
}

/* Hue bins of 15 degrees; a winner also pulls in its two neighbours, so one hue split across a bin edge still wins. */
const HUE_BINS = 24

/* OKLab chroma a pixel needs to count as a colour rather than a grey. JPEG noise on a grey stays well under it. */
const MIN_CHROMA = 0.045

/* Pixels this dark or this light carry no usable hue, whatever their chroma. */
const MIN_LIGHTNESS = 0.18

const MAX_LIGHTNESS = 0.97

/* A handful of stray pixels (compression noise) never decides the colour: a bin needs this share of the sample. */
const MIN_SHARE = 0.005

/* A hue wins only by covering a meaningful share of the frame, so a dull accent (a jacket, a logo) can't tint a thumbnail. */
const MIN_AREA = 0.08

/* A small area still counts when it is vivid, such as a glow or a coloured title, down to this share. */
const MIN_VIVID_AREA = 0.02

const VIVID_CHROMA = 0.12

/* Skin tones (OKLab hue range) are in most thumbnails as small faces and hands, so unless vivid they need a larger share. */
const SKIN_HUES = { from: 15, to: 75 }

const MIN_SKIN_AREA = 0.12

interface Bin {
	count: number
	weight: number
	red: number
	green: number
	blue: number
}

function linear(channel: number): number {
	const value = channel / 255

	return value <= 0.0405 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/** OKLab lightness, chroma and hue (degrees) of an sRGB colour with 0-255 channels. */
function oklch(red: number, green: number, blue: number) {
	const r = linear(red)
	const g = linear(green)
	const b = linear(blue)
	const long = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b)
	const medium = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b)
	const short = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
	const a = 1.978 * long - 2.4286 * medium + 0.4506 * short
	const bAxis = 0.0259 * long + 0.7828 * medium - 0.8087 * short

	return {
		lightness: 0.2105 * long + 0.7936 * medium - 0.0041 * short,
		chroma: Math.hypot(a, bAxis),
		hue: ((Math.atan2(bAxis, a) * 180) / Math.PI + 360) % 360,
	}
}

function binAt(bins: Bin[], index: number): Bin {
	return bins[((index % HUE_BINS) + HUE_BINS) % HUE_BINS] ?? emptyBin()
}

function emptyBin(): Bin {
	return { count: 0, weight: 0, red: 0, green: 0, blue: 0 }
}

/** Whether a hue group covers enough of the frame for its mean chroma and hue: see `MIN_AREA`. */
function qualifies({
	count,
	score,
	pixelCount,
	index,
}: {
	count: number
	score: number
	pixelCount: number
	index: number
}) {
	const share = count / pixelCount
	const vivid = count > 0 && score / count >= VIVID_CHROMA
	const hue = (((index + 0.5) / HUE_BINS) * 360) % 360
	const skin = hue >= SKIN_HUES.from && hue <= SKIN_HUES.to

	if (vivid) {
		return share >= MIN_VIVID_AREA
	}

	return share >= (skin ? MIN_SKIN_AREA : MIN_AREA)
}

/**
 * The most vivid colour in RGBA pixel data, as an `r g b` triplet, or `null` for an image with no
 * colour to speak of. `data` expects RGBA bytes, four per pixel, laid out as `ImageData.data` holds them.
 *
 * Colourfulness is judged perceptually: a pixel counts when its OKLab chroma clears a floor, so a dark
 * teal or a small saturated glow qualifies while grey, near-black and near-white pixels never do. The
 * hue histogram weighs each pixel by its chroma, so area comes first and chroma breaks ties. A hue group has
 * to cover a meaningful share of the frame to win: a vivid one (a blue glow, an orange title) from 2%, a dull
 * one from 8%, a dull skin tone from 12%. A frame where no group qualifies has no dominant colour, and gives
 * `null`. The winning hue's chroma-weighted mean colour is returned.
 */
export function dominantColor(data: ArrayLike<number>): string | null {
	const bins = Array.from({ length: HUE_BINS }, emptyBin)
	const minimum = Math.max(3, Math.ceil((data.length / 4) * MIN_SHARE))

	for (let i = 0; i + 2 < data.length; i += 4) {
		const red = data[i] ?? 0
		const green = data[i + 1] ?? 0
		const blue = data[i + 2] ?? 0
		const { lightness, chroma, hue } = oklch(red, green, blue)

		if (chroma < MIN_CHROMA || lightness < MIN_LIGHTNESS || lightness > MAX_LIGHTNESS) {
			continue
		}

		const bin = binAt(bins, Math.floor((hue / 360) * HUE_BINS))
		const weight = chroma
		bin.count += 1
		bin.weight += weight
		bin.red += red * weight
		bin.green += green * weight
		bin.blue += blue * weight
	}

	const pixelCount = data.length / 4
	let best = { score: 0, from: 0, found: false }

	for (let index = 0; index < HUE_BINS; index += 1) {
		const group = [-1, 0, 1].map((offset) => binAt(bins, index + offset))
		const score = group.reduce((sum, bin) => sum + bin.weight, 0)
		const count = group.reduce((sum, bin) => sum + bin.count, 0)

		if (
			qualifies({ count, score, pixelCount, index }) &&
			count >= minimum &&
			(!best.found || score > best.score)
		) {
			best = { score, from: index - 1, found: true }
		}
	}

	if (!best.found) {
		return null
	}

	const winners = [0, 1, 2].map((offset) => binAt(bins, best.from + offset))
	const total = winners.reduce((sum, bin) => sum + bin.weight, 0)

	function mean(channel: 'red' | 'green' | 'blue') {
		return Math.round(winners.reduce((sum, bin) => sum + bin[channel], 0) / total)
	}

	return [mean('red'), mean('green'), mean('blue')].join(' ')
}

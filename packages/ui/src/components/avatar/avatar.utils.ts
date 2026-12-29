import { uiInvariant } from '../../lib/invariant'

/** Rendered CSS width in px per size; the image is also generated at 2x. */
const SIZES = { xs: 32, sm: 40, md: 48, lg: 80, xl: 104 }

export type Size = keyof typeof SIZES

/** Two words give both initials, a single word gives its first two letters. */
export function getInitials(name = ''): string {
	const words = name.trim().split(/\s+/v).filter(Boolean)

	return words.length > 1
		? firstGraphemes(words[0], 1) + firstGraphemes(words[1], 1)
		: firstGraphemes(words[0] ?? '', 2)
}

/* Shared: a list draws an avatar per row, and building a segmenter costs far more than using one. */
const segmenter = new Intl.Segmenter()

/** The first user-perceived characters, so an emoji or a combined accent stays whole. */
function firstGraphemes(text: string, count: number): string {
	let end = 0
	let left = count

	for (const { index, segment } of segmenter.segment(text)) {
		end = index + segment.length
		left -= 1

		if (left === 0) {
			break
		}
	}

	return text.slice(0, end)
}

const encoder = new TextEncoder()

/*
 * Kit seed rule: FNV-1a over UTF-8 bytes, turned into hues by `avatar.css`. Only the top 24 bits
 * go to CSS, because Firefox does CSS math in 32-bit floats and would round anything larger.
 */
export function getHash(name: string): number {
	const hash = encoder.encode(name).reduce(
		// oxlint-disable-next-line no-bitwise -- FNV-1a works on unsigned 32-bit integers
		(currentHash, byte) => Math.imul(currentHash ^ byte, 0x01_00_01_93) >>> 0,
		0x81_1c_9d_c5,
	)

	return Math.floor(hash / 2 ** 8)
}

export function getPixelSize(size: Size): number {
	uiInvariant(size in SIZES, () => `Invalid avatar size: ${size}`)

	return SIZES[size]
}

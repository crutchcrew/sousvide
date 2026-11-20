import { uiInvariant } from '../../lib/invariant'

/** Rendered CSS width in px per size; the image is also generated at 2x. */
const SIZES = { xs: 32, sm: 40, md: 48, lg: 80, xl: 104 }

export type Size = keyof typeof SIZES

/** Two words give both initials, a single word gives its first two letters. */
export function getInitials(name = ''): string {
	const words = name.trim().split(/\s+/v).filter(Boolean)

	const letters =
		words.length > 1
			? words
					.slice(0, 2)
					.map((word) => graphemesOf(word)[0])
					.join('')
			: graphemesOf(words[0] ?? '')
					.slice(0, 2)
					.join('')

	return letters
}

/** User-perceived characters, so an emoji or a combined accent stays whole. */
function graphemesOf(text: string): string[] {
	return Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment)
}

/*
 * Kit seed rule: FNV-1a over UTF-8 bytes, turned into hues by `avatar.css`. Only the top 24 bits
 * go to CSS, because Firefox does CSS math in 32-bit floats and would round anything larger.
 */
export function getHash(name: string): number {
	const hash = [...new TextEncoder().encode(name)].reduce(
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

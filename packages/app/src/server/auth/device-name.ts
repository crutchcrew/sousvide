/**
 * A device name as it may be shown next to a sign-in question: each run of white space and control
 * characters is one space, and format, surrogate and private-use characters (zero-width and
 * direction-override ones among them) are gone, so the name can't hide or reorder the text around
 * it. Letters of any script, digits, punctuation and symbols stay. Null when nothing is left.
 */
export function cleanDeviceName(name: string): string | null {
	const cleaned = name
		.replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ')
		.replaceAll(/[\p{Cf}\p{Cs}\p{Co}]+/gu, '')
		.replaceAll(/ {2,}/gu, ' ')
		.trim()

	return cleaned === '' ? null : cleaned
}

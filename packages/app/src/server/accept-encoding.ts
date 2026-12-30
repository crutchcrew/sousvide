export type ContentCoding = 'br' | 'gzip'

/** Select an available coding by quality, preferring brotli on a tie. */
export function acceptEncoding(
	header: string | null | undefined,
	offered: readonly ContentCoding[] = ['br', 'gzip'],
): ContentCoding | undefined {
	const qualities = new Map<string, number>()

	for (const part of header?.split(',') ?? []) {
		const [name = '', ...parameters] = part.trim().toLowerCase().split(';')
		const parameter = parameters.find((value) => /^\s*q\s*=/u.test(value))

		const quality =
			parameter === undefined ? 1 : Number(parameter.slice(parameter.indexOf('=') + 1))

		qualities.set(
			name.trim(),
			Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0,
		)
	}

	let selected: ContentCoding | undefined
	let best = 0

	for (const coding of ['br', 'gzip'] as const) {
		const quality =
			qualities.get(coding) ??
			(coding === 'gzip' ? qualities.get('x-gzip') : undefined) ??
			qualities.get('*') ??
			0

		if (offered.includes(coding) && quality > best) {
			selected = coding
			best = quality
		}
	}

	return selected
}

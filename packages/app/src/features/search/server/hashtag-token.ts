/* Src/invidious/hashtag.cr generate_continuation at UPSTREAM.sha (57cc097): protobuf by hand, as youtubei.js has no hashtag paging. */
const encoder = new TextEncoder()

function varint(value: number): number[] {
	const bytes: number[] = []
	let rest = value

	while (rest > 0x7f) {
		bytes.push((rest % 128) + 128)
		rest = Math.floor(rest / 128)
	}

	bytes.push(rest)

	return bytes
}

function numberField(field: number, value: number): number[] {
	return [...varint(field * 8), ...varint(value)]
}

function bytesField(field: number, value: Uint8Array | number[]): number[] {
	return [...varint(field * 8 + 2), ...varint(value.length), ...value]
}

function textField(field: number, value: string): number[] {
	return bytesField(field, encoder.encode(value))
}

function base64Url(bytes: number[]): string {
	return new Uint8Array(bytes).toBase64({ alphabet: 'base64url' })
}

export function hashtagContinuation(hashtag: string, cursor: number): string {
	const position = [...numberField(1, cursor), ...numberField(2, 0)]

	const query = [
		...numberField(1, 60),
		...textField(15, base64Url(position)),
		...bytesField(93, [...textField(1, hashtag), ...numberField(2, 0), ...numberField(3, 1)]),
	]

	const outer = bytesField(80_226_972, [
		...textField(2, 'FEhashtag'),
		...textField(3, base64Url(query)),
		...textField(35, 'browse-feedFEhashtag'),
	])

	return base64Url(outer)
}

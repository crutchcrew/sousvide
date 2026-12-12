/* PNG images for the avatar uploads, made here so the script carries no binary files. */
import { crc32, deflateSync } from 'node:zlib'

function chunk(kind: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length)
	const view = new DataView(out.buffer)

	view.setUint32(0, data.length)
	out.set(new TextEncoder().encode(kind), 4)
	out.set(data, 8)
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))

	return out
}

/** An RGBA PNG of a gradient, `width` × `height`. */
export function png(width: number, height: number): Uint8Array {
	const header = new Uint8Array(13)
	const view = new DataView(header.buffer)

	view.setUint32(0, width)
	view.setUint32(4, height)
	header.set([8, 6, 0, 0, 0], 8)

	const rows = new Uint8Array(height * (1 + width * 4))

	for (let y = 0; y < height; y += 1) {
		const start = y * (1 + width * 4)

		for (let x = 0; x < width; x += 1) {
			rows.set([(x * 255) / width, (y * 255) / height, 128, 255], start + 1 + x * 4)
		}
	}

	const parts = [
		new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', new Uint8Array()),
	]

	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
	let offset = 0

	for (const part of parts) {
		out.set(part, offset)
		offset += part.length
	}

	return out
}

export const WIDE_PNG = png(48, 20)

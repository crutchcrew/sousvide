import { deflateSync, hash } from 'bun'

interface ZipEntryMeta {
	name: Uint8Array
	crc: number
	compressedSize: number
	uncompressedSize: number
}

function writeHeaderFields(view: DataView, offset: number, meta: ZipEntryMeta): void {
	view.setUint16(offset, 20, true)
	view.setUint16(offset + 4, 8, true)
	view.setUint32(offset + 10, meta.crc, true)
	view.setUint32(offset + 14, meta.compressedSize, true)
	view.setUint32(offset + 18, meta.uncompressedSize, true)
	view.setUint16(offset + 22, meta.name.length, true)
}

/** Packs a single deflated entry using Bun's native zlib instead of pure-JS deflate. */
export function singleDeflatedZip(
	entryName: string,
	data: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
	const name = new TextEncoder().encode(entryName)
	const compressed = deflateSync(data, { level: 6 })

	const meta: ZipEntryMeta = {
		name,
		crc: hash.crc32(data),
		compressedSize: compressed.length,
		uncompressedSize: data.length,
	}

	const localSize = 30 + name.length
	const cdOffset = localSize + compressed.length
	const cdSize = 46 + name.length
	const eocdOffset = cdOffset + cdSize
	const out = new Uint8Array(eocdOffset + 22)
	const view = new DataView(out.buffer)

	view.setUint32(0, 0x04_03_4b_50, true)
	writeHeaderFields(view, 4, meta)
	out.set(name, 30)
	out.set(compressed, localSize)

	view.setUint32(cdOffset, 0x02_01_4b_50, true)
	view.setUint16(cdOffset + 4, 20, true)
	writeHeaderFields(view, cdOffset + 6, meta)
	out.set(name, cdOffset + 46)

	view.setUint32(eocdOffset, 0x06_05_4b_50, true)
	view.setUint16(eocdOffset + 8, 1, true)
	view.setUint16(eocdOffset + 10, 1, true)
	view.setUint32(eocdOffset + 12, cdSize, true)
	view.setUint32(eocdOffset + 16, cdOffset, true)

	return out
}

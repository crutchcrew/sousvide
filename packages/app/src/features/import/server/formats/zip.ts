import { Inflate } from 'fflate'

import { BODY_LIMITS } from '#/server/limits'

import { TakeoutFormatError } from '../takeout'
import { MissingNewPipeDatabaseError } from './common'

const MAX_DATABASE_SIZE = BODY_LIMITS.history * 4

const MAX_ENTRIES = 50

/** Only read the database; never extract paths or inflate unrelated settings entries. */
// oxlint-disable-next-line eslint/max-statements -- ZIP directory validation stays together before any inflation
export function extractNewPipeDatabase(bytes: Uint8Array, cap = MAX_DATABASE_SIZE): Uint8Array {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let end = bytes.length - 22

	while (end >= Math.max(0, bytes.length - 65_557) && view.getUint32(end, true) !== 0x06_05_4b_50) {
		end -= 1
	}

	if (end < 0 || end < bytes.length - 65_557) {
		throw invalid()
	}

	const count = view.getUint16(end + 10, true)

	if (count > MAX_ENTRIES) {
		throw new TakeoutFormatError('NewPipe ZIP has more than 50 entries')
	}

	if (
		view.getUint16(end + 4, true) !== 0 ||
		view.getUint16(end + 6, true) !== 0 ||
		view.getUint16(end + 8, true) !== count ||
		end + 22 + view.getUint16(end + 20, true) !== bytes.length
	) {
		throw invalid()
	}

	let offset = view.getUint32(end + 16, true)
	const directoryEnd = offset + view.getUint32(end + 12, true)

	if (directoryEnd !== end) {
		throw invalid()
	}

	let database: ZipDatabase | null = null

	for (let index = 0; index < count; index += 1) {
		if (offset + 46 > end || view.getUint32(offset, true) !== 0x02_01_4b_50) {
			throw invalid()
		}

		const nameLength = view.getUint16(offset + 28, true)

		const next =
			offset +
			46 +
			nameLength +
			view.getUint16(offset + 30, true) +
			view.getUint16(offset + 32, true)

		if (next > end) {
			throw invalid()
		}

		const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength))

		if (name === 'newpipe.db') {
			if (database) {
				throw invalid()
			}

			database = readDatabaseHeader(view, { offset, end }, cap)
		}

		offset = next
	}

	if (offset !== directoryEnd) {
		throw invalid()
	}

	if (!database) {
		throw new MissingNewPipeDatabaseError('NewPipe ZIP must contain one newpipe.db entry')
	}

	return inflateDatabase(bytes, database, cap)
}

interface ZipDatabase {
	start: number
	compressed: number
	size: number
	method: number
}

function invalid(): TakeoutFormatError {
	return new TakeoutFormatError('Invalid NewPipe ZIP export')
}

function inflateDatabase(bytes: Uint8Array, database: ZipDatabase, cap: number): Uint8Array {
	const { start, compressed, size, method } = database

	if (method === 0) {
		if (compressed > cap || compressed !== size) {
			throw invalid()
		}

		return bytes.slice(start, start + compressed)
	}

	const chunks: Uint8Array[] = []
	let inflated = 0

	const inflater = new Inflate((chunk) => {
		inflated += chunk.length

		if (inflated > cap) {
			throw new TakeoutFormatError('NewPipe database exceeds the decompression limit')
		}

		chunks.push(chunk)
	})

	// Small input chunks bound each inflater allocation, including exports with forged sizes.
	try {
		for (let position = start; position < start + compressed; position += 1024) {
			const stop = Math.min(position + 1024, start + compressed)
			inflater.push(bytes.subarray(position, stop), stop === start + compressed)
		}
	} catch (error) {
		if (error instanceof TakeoutFormatError) {
			throw error
		}

		throw invalid()
	}

	if (inflated !== size) {
		throw invalid()
	}

	const output = new Uint8Array(inflated)
	let position = 0

	for (const chunk of chunks) {
		output.set(chunk, position)
		position += chunk.length
	}

	return output
}

function readDatabaseHeader(
	view: DataView,
	location: { offset: number; end: number },
	cap: number,
): ZipDatabase {
	const { offset, end } = location
	const size = view.getUint32(offset + 24, true)

	if (size > cap) {
		throw new TakeoutFormatError('NewPipe database exceeds the decompression limit')
	}

	const method = view.getUint16(offset + 10, true)
	const local = view.getUint32(offset + 42, true)

	if (
		view.getUint16(offset + 8, true) % 2 !== 0 ||
		![0, 8].includes(method) ||
		local + 30 > offset ||
		view.getUint32(local, true) !== 0x04_03_4b_50
	) {
		throw invalid()
	}

	if (view.getUint32(local + 22, true) > cap) {
		throw new TakeoutFormatError('NewPipe database exceeds the decompression limit')
	}

	const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
	const compressed = view.getUint32(offset + 20, true)

	if (start + compressed > view.getUint32(end + 16, true)) {
		throw invalid()
	}

	return { start, compressed, size, method }
}

/** A ZIP's first bytes, whatever the file is called. */
export async function isZip(source: Blob): Promise<boolean> {
	const head = new TextDecoder().decode(await source.slice(0, 4).arrayBuffer())

	return head === 'PK\u0003\u0004'
}

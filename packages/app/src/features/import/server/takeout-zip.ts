import { BODY_LIMITS } from '#/server/limits'

import { TakeoutFormatError } from './takeout'
import { baseName, selectEntries } from './takeout-entries'
import { inflateStream } from './zip-stream'

/*
 * Reads the YouTube files out of a Google Takeout archive without holding it in memory. The archive
 * is a `Blob` (a file on disk in production), so only the ZIP directory and the entries that are
 * used are ever read. The directory is validated before anything is inflated; only the three kinds
 * of file the import understands are touched (by their path inside the archive, never extracted to
 * disk); and every entry is inflated against a hard size cap whatever its header claims. The CSVs
 * are small and come back as text; the watch history, which can be hundreds of megabytes, comes back
 * as a stream so the parser sees it a few kilobytes at a time.
 * Which entries those are is `takeout-entries.ts`'s to say.
 */

/** A Takeout of every Google product lists thousands of entries; only the YouTube ones are read. */
const MAX_ENTRIES = 50_000

const END_RECORD = 22

const MAX_COMMENT = 65_535

const DEFAULT_LIMITS = {
	file: BODY_LIMITS.import,
	batch: BODY_LIMITS.importBatch,
	history: BODY_LIMITS.history,
}

export interface TakeoutArchive {
	/** Text of `subscriptions/subscriptions.csv`, or null when the archive has none. */
	subscriptions: string | null
	/** The `playlists/*.csv` files by base name; `playlists.csv` (the index) is among them. */
	playlists: { name: string; csv: string }[]
	/** `history/watch-history.json` as a stream, or null (the HTML history is not supported). */
	history: ReadableStream<Uint8Array> | null
	/** The archive has the watch history as HTML, Takeout's default format, which is not read. */
	htmlHistory: boolean
}

interface Entry {
	name: string
	method: number
	compressed: number
	size: number
	local: number
}

const SIGNATURE = { end: 0x06_05_4b_50, central: 0x02_01_4b_50, local: 0x04_03_4b_50 } as const

export async function readTakeoutZip(
	source: Blob,
	limits = DEFAULT_LIMITS,
): Promise<TakeoutArchive> {
	const entries = await listEntries(source)

	const wanted = await selectEntries(entries, async (entry) => {
		const stream = await openEntry(source, entry, Number.POSITIVE_INFINITY)

		return stream
	})

	const archive: TakeoutArchive = {
		subscriptions: null,
		playlists: [],
		history: null,
		htmlHistory: wanted.htmlHistory,
	}

	if (wanted.subscriptions) {
		archive.subscriptions = await readText(source, wanted.subscriptions, limits.file)
	}

	let playlistBytes = 0

	for (const entry of wanted.playlists) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		const csv = await readText(source, entry, limits.file)
		playlistBytes += new TextEncoder().encode(csv).length

		if (playlistBytes > limits.batch) {
			throw new TakeoutFormatError('The playlist files in the archive are too large')
		}

		archive.playlists.push({ name: baseName(entry.name), csv })
	}

	if (wanted.history) {
		archive.history = await openEntry(source, wanted.history, limits.history)
	}

	return archive
}

function invalid(message = 'Invalid ZIP archive'): TakeoutFormatError {
	return new TakeoutFormatError(message)
}

async function bytesAt(source: Blob, start: number, length: number): Promise<DataView> {
	const buffer = await source.slice(start, start + length).arrayBuffer()

	if (buffer.byteLength !== length) {
		throw invalid()
	}

	return new DataView(buffer)
}

// oxlint-disable-next-line eslint/max-statements -- the directory is validated in one pass before any inflation
async function listEntries(source: Blob): Promise<Entry[]> {
	if (source.size < END_RECORD) {
		throw invalid('This is not a ZIP archive')
	}

	const tailLength = Math.min(source.size, END_RECORD + MAX_COMMENT)
	const tailStart = source.size - tailLength
	const tail = await bytesAt(source, tailStart, tailLength)
	let end = tailLength - END_RECORD

	while (end >= 0 && tail.getUint32(end, true) !== SIGNATURE.end) {
		end -= 1
	}

	if (end < 0) {
		throw invalid('This is not a ZIP archive')
	}

	const count = tail.getUint16(end + 10, true)

	if (count > MAX_ENTRIES) {
		throw new TakeoutFormatError(`The archive has more than ${MAX_ENTRIES} entries`)
	}

	const directoryLength = tail.getUint32(end + 12, true)
	const directoryStart = tail.getUint32(end + 16, true)

	if (
		tail.getUint16(end + 4, true) !== 0 ||
		tail.getUint16(end + 6, true) !== 0 ||
		tail.getUint16(end + 8, true) !== count ||
		tailStart + end + END_RECORD + tail.getUint16(end + 20, true) !== source.size ||
		directoryStart + directoryLength !== tailStart + end
	) {
		throw invalid()
	}

	const directory = await bytesAt(source, directoryStart, directoryLength)
	const decoder = new TextDecoder()
	const entries: Entry[] = []
	let offset = 0

	for (let index = 0; index < count; index += 1) {
		if (offset + 46 > directoryLength || directory.getUint32(offset, true) !== SIGNATURE.central) {
			throw invalid()
		}

		const nameLength = directory.getUint16(offset + 28, true)

		const next =
			offset +
			46 +
			nameLength +
			directory.getUint16(offset + 30, true) +
			directory.getUint16(offset + 32, true)

		if (next > directoryLength) {
			throw invalid()
		}

		/* An encrypted entry sets bit 0 of the general purpose flags; it can't be read, so it gets no method. */
		const encrypted = directory.getUint16(offset + 8, true) % 2 !== 0

		entries.push({
			name: decoder.decode(new Uint8Array(directory.buffer, offset + 46, nameLength)),
			method: encrypted ? -1 : directory.getUint16(offset + 10, true),
			compressed: directory.getUint32(offset + 20, true),
			size: directory.getUint32(offset + 24, true),
			local: directory.getUint32(offset + 42, true),
		})
		offset = next
	}

	if (offset !== directoryLength) {
		throw invalid()
	}

	return entries
}

async function readText(source: Blob, entry: Entry, cap: number): Promise<string> {
	return new Response(await openEntry(source, entry, cap)).text()
}

/** The entry's content as a stream, at most `cap` bytes whatever its header declares. */
async function openEntry(
	source: Blob,
	entry: Entry,
	cap: number,
): Promise<ReadableStream<Uint8Array>> {
	const { method, compressed, size, local } = entry
	const name = baseName(entry.name)

	if (size > cap) {
		throw new TakeoutFormatError(`“${name}” is too large to import`)
	}

	if (![0, 8].includes(method) || local + 30 > source.size) {
		throw invalid(`“${name}” cannot be read from this archive`)
	}

	const header = await bytesAt(source, local, 30)

	if (header.getUint32(0, true) !== SIGNATURE.local) {
		throw invalid(`“${name}” cannot be read from this archive`)
	}

	const start = local + 30 + header.getUint16(26, true) + header.getUint16(28, true)

	if (start + compressed > source.size) {
		throw invalid()
	}

	const input = source.slice(start, start + compressed).stream()

	if (method === 0) {
		if (compressed !== size) {
			throw invalid()
		}

		return input
	}

	return inflateStream(input, { name, size, cap })
}

import { Zip, ZipDeflate } from 'fflate'

import { encoded, type Parts } from './stream'

export interface ZipEntry {
	/** The folder inside the archive, such as `playlists` or `a/b`. It is used as it is, so never user text. */
	folder?: string
	/** The start of the file name. Any text, such as a playlist title: what a file name can't have is replaced. */
	name: string
	/** The end of the file name, such as `.db` or `-videos.csv`. The number that tells two equal names apart goes before it. */
	suffix: string
	content: Parts
}

/** Compressed at a time, so a large part doesn't hold up other requests: about what deflate collects before it writes. */
const STEP = 65_536

/** File systems allow 255 bytes; the rest is for the number and the suffix. */
const MAX_NAME_BYTES = 200

/** Separators and what Windows refuses in a file name. */
const UNSAFE = /[\p{Cc}/\\:*?"<>|]/gu

/** Windows takes a name for a device by what is before its first dot: `CON.notes` is one, `CON-videos` is not. */
const DEVICE = /^(?=(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\.)/iu

function safeName(text: string): string {
	// Names that begin with a dot are hidden, or point to a folder.
	const name = text
		.toWellFormed()
		.replaceAll(UNSAFE, '_')
		.replace(/^\.+/u, '_')
		.replace(DEVICE, '_')

	const bytes = new Uint8Array(MAX_NAME_BYTES)
	const { read } = new TextEncoder().encodeInto(name, bytes)

	// The cut can end in a space, which an importer drops: two names would then be one.
	return name.slice(0, read).trimEnd() || '_'
}

/** The entry's path, different from every one in `taken` also where case or Unicode form don't count. */
function uniquePath({ folder, name, suffix }: ZipEntry, taken: Set<string>): string {
	const start = `${folder === undefined ? '' : `${folder}/`}${safeName(name)}`
	let path = `${start}${suffix}`

	for (let number = 2; taken.has(path.normalize('NFC').toLowerCase()); number += 1) {
		path = `${start} (${number})${suffix}`
	}

	taken.add(path.normalize('NFC').toLowerCase())

	return path
}

/**
 * A ZIP archive in pieces, for `streamParts`. Entries are written one after another, and each only as
 * fast as the client takes it, so memory holds a part and its compression window, never an entry.
 */
export async function* zipParts(
	entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>,
	now: Date,
): AsyncGenerator<Uint8Array, undefined> {
	const taken = new Set<string>()
	let ready: Uint8Array[] = []

	const archive = new Zip((error, bytes) => {
		if (error) {
			throw error
		}

		ready.push(bytes)
	})

	function* written(): Generator<Uint8Array, undefined> {
		const pieces = ready.filter((bytes) => bytes.length > 0)
		ready = []
		yield* pieces
	}

	for await (const entry of entries) {
		const file = new ZipDeflate(uniquePath(entry, taken))
		file.mtime = now
		archive.add(file)

		for await (const bytes of encoded(entry.content)) {
			for (let start = 0; start < bytes.length; start += STEP) {
				file.push(new Uint8Array(bytes.subarray(start, start + STEP)))
				yield* written()
			}
		}

		file.push(new Uint8Array(0), true)
		yield* written()
	}

	archive.end()
	yield* written()
}

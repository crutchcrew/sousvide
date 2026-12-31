import { $, CryptoHasher, file, Glob, write } from 'bun'
import { join } from 'node:path'

export interface CachedImage {
	bytes: Uint8Array<ArrayBuffer>
	format: string
}

export interface ImageCache {
	get: (key: string) => Promise<CachedImage | null>
	put: (key: string, bytes: Uint8Array, format: string) => Promise<void>
	/** Bytes held on disk, as far as the index knows. */
	size: () => Promise<number>
}

interface Entry {
	format: string
	size: number
}

interface ScannedEntry {
	name: string
	entry: Entry
	modified: number
}

/*
 * How many files a start inspects at once. One at a time, a full cache holds the first thumbnail back
 * for seconds; more than this gained almost nothing when measured.
 */
const SCAN_BATCH = 32

const TEMPORARY_SUFFIX = '.tmp'

/*
 * How long a failed start is served before the next call tries again. Long enough that a broken disk
 * costs one attempt per window rather than one per thumbnail request; short enough that a repaired
 * directory is picked up without a restart.
 */
const RETRY_DELAY_MS = 10_000

/*
 * The directory may be shared with other files (it defaults to a folder under the data directory), so
 * the cache only reads, cleans up and evicts the names it writes itself: a SHA-256 hex digest and the
 * image format, plus the temporary suffix while a write is in flight. The format is usually webp, but
 * the image service passes an image it cannot decode through in its source format.
 */
const FORMAT = /^[a-z0-9]{1,10}$/u

const OWNED = /^(?<name>[0-9a-f]{64})\.(?<format>[a-z0-9]{1,10})(?<temporary>\.tmp)?$/u

function hashKey(key: string): string {
	return new CryptoHasher('sha256').update(key).digest('hex')
}

/** The entry a listed file holds, or null when the file isn't the cache's or was an unfinished write. */
async function inspect(dir: string, path: string): Promise<ScannedEntry | null> {
	const owned = OWNED.exec(path)?.groups

	if (owned === undefined) {
		return null
	}

	// Read from the match, not the name: a finished entry may itself have the format `tmp`.
	if (owned.temporary === TEMPORARY_SUFFIX) {
		// A write that never finished; its content can't be trusted.
		await file(join(dir, path)).delete()

		return null
	}

	const { name, format } = owned
	const { size, mtimeMs } = await file(join(dir, path)).stat()

	return { name, entry: { format, size }, modified: mtimeMs }
}

/**
 * The finished entries the cache stored in `dir`, oldest first, after deleting its unfinished writes.
 * Creates the directory when it is missing.
 */
async function scanOwned(dir: string): Promise<ScannedEntry[]> {
	await $`mkdir -p ${dir}`

	const paths = await Array.fromAsync(new Glob('*').scan({ cwd: dir, absolute: false }))
	const found: ScannedEntry[] = []

	for (let start = 0; start < paths.length; start += SCAN_BATCH) {
		const batch = paths.slice(start, start + SCAN_BATCH)

		// Settled, not all: a failed scan must have nothing still running when the next one starts.
		// oxlint-disable-next-line eslint/no-await-in-loop -- One batch at a time is the bound.
		const results = await Promise.allSettled(batch.map(async (path) => inspect(dir, path)))

		// In listing order, so files with the same time sort the same way on every start.
		for (const result of results) {
			if (result.status === 'rejected') {
				throw result.reason
			}

			if (result.value !== null) {
				found.push(result.value)
			}
		}
	}

	// Oldest first, so the least recently written files are evicted first after a restart.
	found.sort((first, second) => first.modified - second.modified)

	return found
}

/**
 * Runs `start` once and shares it with every caller. A run that fails is served for `retryDelayMs`; the
 * first call after that runs it again.
 */
function startOnce(start: () => Promise<void>, retryDelayMs: number): () => Promise<void> {
	let ready: Promise<void> | null = null
	/** When a failed run may be tried again; null while none has failed. */
	let retryAt: number | null = null

	async function attempt(): Promise<void> {
		try {
			await start()
		} catch (error) {
			retryAt = Date.now() + retryDelayMs

			throw error
		}
	}

	return async () => {
		if (ready === null || (retryAt !== null && Date.now() >= retryAt)) {
			retryAt = null
			ready = attempt()
		}

		await ready
	}
}

/**
 * A bounded on-disk cache of transformed images. The index is a `Map` whose insertion order is the
 * recency order (oldest first), so eviction takes keys from the front and a hit re-inserts its key at
 * the back. It is built from the directory, so a restart keeps what a previous run stored. A build that
 * fails is tried again on a call made after `retryDelayMs`.
 */
export function createImageCache({
	dir,
	maxBytes,
	retryDelayMs = RETRY_DELAY_MS,
}: {
	dir: string
	maxBytes: number
	retryDelayMs?: number
}): ImageCache {
	const index = new Map<string, Entry>()
	let total = 0

	function pathOf(name: string, { format }: Entry): string {
		return join(dir, `${name}.${format}`)
	}

	async function load(): Promise<void> {
		// A failed build may have indexed files before it stopped; start from nothing.
		index.clear()
		total = 0

		for (const { name, entry } of await scanOwned(dir)) {
			index.set(name, entry)
			total += entry.size
		}

		await evict()
	}

	// Every call waits here until a build succeeds, so nothing else touches the index while one runs.
	const initialize = startOnce(load, retryDelayMs)

	async function remove(name: string): Promise<void> {
		const entry = index.get(name)

		if (entry === undefined) {
			return
		}

		index.delete(name)
		total -= entry.size
		await file(pathOf(name, entry)).delete()
	}

	async function evict(): Promise<void> {
		while (total > maxBytes) {
			const oldest = index.keys().next()

			if (oldest.done === true) {
				return
			}

			// oxlint-disable-next-line eslint/no-await-in-loop
			await remove(oldest.value)
		}
	}

	return {
		async get(key) {
			await initialize()

			const name = hashKey(key)
			const entry = index.get(name)

			if (entry === undefined) {
				return null
			}

			const stored = file(pathOf(name, entry))

			if (!(await stored.exists())) {
				// Deleted behind our back; forget it so it is rebuilt.
				index.delete(name)
				total -= entry.size

				return null
			}

			index.delete(name)
			index.set(name, entry)

			return { bytes: await stored.bytes(), format: entry.format }
		},

		async put(key, bytes, format) {
			// Any other format would be written under a name the next start doesn't recognise as its own.
			if (!FORMAT.test(format)) {
				throw new Error(`Unsupported image cache format: ${format}`)
			}

			await initialize()

			const name = hashKey(key)

			// Replacing an entry drops its old file first, which may have another format.
			await remove(name)

			// An image that can't fit would only evict everything else.
			if (bytes.byteLength > maxBytes) {
				return
			}

			const entry = { format, size: bytes.byteLength }
			const path = pathOf(name, entry)
			const temporary = `${path}${TEMPORARY_SUFFIX}`

			// Rename into place so a crash never leaves a truncated file that a later start would serve.
			await write(temporary, bytes)
			await $`mv ${temporary} ${path}`

			index.set(name, entry)
			total += entry.size
			await evict()
		},

		async size() {
			await initialize()

			return total
		},
	}
}

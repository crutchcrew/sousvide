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

const TEMPORARY_SUFFIX = '.tmp'

function hashKey(key: string): string {
	return new CryptoHasher('sha256').update(key).digest('hex')
}

/**
 * A bounded on-disk cache of transformed images. The index is a `Map` whose insertion order is the
 * recency order (oldest first), so eviction takes keys from the front and a hit re-inserts its key at
 * the back. It is built once from the directory, so a restart keeps what a previous run stored.
 */
export function createImageCache({ dir, maxBytes }: { dir: string; maxBytes: number }): ImageCache {
	const index = new Map<string, Entry>()
	let total = 0
	let ready: Promise<void> | null = null

	function pathOf(name: string, { format }: Entry): string {
		return join(dir, `${name}.${format}`)
	}

	async function load(): Promise<void> {
		await $`mkdir -p ${dir}`

		const found: { name: string; entry: Entry; modified: number }[] = []

		for await (const path of new Glob('*.*').scan({ cwd: dir, absolute: false })) {
			if (path.endsWith(TEMPORARY_SUFFIX)) {
				// A write that never finished; its content can't be trusted.
				await file(join(dir, path)).delete()
				continue
			}

			const dot = path.lastIndexOf('.')
			const { size, mtimeMs } = await file(join(dir, path)).stat()

			found.push({
				name: path.slice(0, dot),
				entry: { format: path.slice(dot + 1), size },
				modified: mtimeMs,
			})
		}

		// Oldest first, so the least recently written files are evicted first after a restart.
		found.sort((first, second) => first.modified - second.modified)

		for (const { name, entry } of found) {
			index.set(name, entry)
			total += entry.size
		}

		await evict()
	}

	async function initialize(): Promise<void> {
		ready ??= load()

		await ready
	}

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

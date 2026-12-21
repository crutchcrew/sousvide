import { $, CryptoHasher, file, Glob, sleep, write } from 'bun'
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'
import { getuid } from 'node:process'

import { createImageCache } from './image-cache'

function bytesOf(length: number, fill = 1) {
	return new Uint8Array(length).fill(fill)
}

/** The name the cache stores a key under, without its format. */
function nameOf(key: string) {
	return new CryptoHasher('sha256').update(key).digest('hex')
}

/* The error a call rejects with; Bun types the `rejects` matcher as void, which lint won't await. */
async function failure(call: Promise<unknown>): Promise<Error | null> {
	try {
		await call

		return null
	} catch (error) {
		return error instanceof Error
			? error
			: new Error('Rejected with a non-Error value', { cause: error })
	}
}

/** A small SQLite database, standing in for one an operator keeps next to the cache. */
function createDatabase(path: string) {
	const database = new Database(path)

	database.run('CREATE TABLE note (body TEXT)')
	database.run("INSERT INTO note VALUES ('keep me')")
	database.close()
}

function readDatabase(path: string) {
	const database = new Database(path, { readonly: true })
	const rows = database.query('SELECT body FROM note').all()

	database.close()

	return rows
}

describe('createImageCache', () => {
	const dir = `/tmp/image-cache-${crypto.randomUUID()}`

	afterEach(async () => {
		await $`rm -rf ${dir}`
	})

	describe('get and put', () => {
		it('misses before a put and hits afterwards with the stored bytes and format', async () => {
			const cache = createImageCache({ dir, maxBytes: 1000 })

			expect(await cache.get('a')).toBeNull()

			await cache.put('a', bytesOf(10, 7), 'webp')

			expect(await cache.get('a')).toEqual({ bytes: bytesOf(10, 7), format: 'webp' })
			expect(await cache.get('b')).toBeNull()
		})

		it('replaces an existing key and counts only the new size', async () => {
			const cache = createImageCache({ dir, maxBytes: 1000 })

			await cache.put('a', bytesOf(10), 'webp')
			await cache.put('a', bytesOf(4, 2), 'avif')

			expect(await cache.get('a')).toEqual({ bytes: bytesOf(4, 2), format: 'avif' })
			expect(await cache.size()).toBe(4)
		})

		it('does not store an image larger than the whole cache', async () => {
			const cache = createImageCache({ dir, maxBytes: 5 })

			await cache.put('a', bytesOf(6), 'webp')

			expect(await cache.get('a')).toBeNull()
			expect(await cache.size()).toBe(0)
		})
	})

	describe('eviction', () => {
		it('removes the least recently used entries once over the byte limit', async () => {
			const cache = createImageCache({ dir, maxBytes: 25 })

			await cache.put('a', bytesOf(10), 'webp')
			await cache.put('b', bytesOf(10), 'webp')
			// Reading a makes b the least recently used.
			await cache.get('a')
			await cache.put('c', bytesOf(10), 'webp')

			expect(await cache.get('b')).toBeNull()
			expect(await cache.get('a')).toBeDefined()
			expect(await cache.get('c')).toBeDefined()
			expect(await cache.size()).toBe(20)
		})

		it('deletes the evicted file from disk', async () => {
			const cache = createImageCache({ dir, maxBytes: 10 })

			await cache.put('a', bytesOf(10), 'webp')
			await cache.put('b', bytesOf(10), 'webp')

			const files = await Array.fromAsync(new Glob('*').scan({ cwd: dir }))

			expect(files).toHaveLength(1)
		})
	})

	describe('restart', () => {
		it('rebuilds the index from the files a previous cache stored', async () => {
			const first = createImageCache({ dir, maxBytes: 1000 })

			await first.put('a', bytesOf(10, 3), 'webp')
			await first.put('b', bytesOf(20, 4), 'webp')

			const second = createImageCache({ dir, maxBytes: 1000 })

			expect(await second.get('a')).toEqual({ bytes: bytesOf(10, 3), format: 'webp' })
			expect(await second.size()).toBe(30)
		})

		it('evicts down to a smaller limit when it starts', async () => {
			const first = createImageCache({ dir, maxBytes: 1000 })

			await first.put('a', bytesOf(10), 'webp')
			await sleep(20)
			await first.put('b', bytesOf(10), 'webp')

			const second = createImageCache({ dir, maxBytes: 10 })

			expect(await second.get('a')).toBeNull()
			expect(await second.get('b')).toBeDefined()
		})

		it('discards a write that never finished', async () => {
			const temporary = `${dir}/${nameOf('a')}.webp.tmp`

			await $`mkdir -p ${dir}`
			await write(temporary, bytesOf(5))

			const cache = createImageCache({ dir, maxBytes: 1000 })

			expect(await cache.size()).toBe(0)
			expect(await file(temporary).exists()).toBe(false)
		})
	})

	describe('a failed start', () => {
		// Root can delete from a read-only directory, so the failed eviction this relies on never happens.
		it.skipIf(getuid?.() === 0)(
			'starts again from a clean index once the directory is usable',
			async () => {
				const first = createImageCache({ dir, maxBytes: 1000 })

				await first.put('a', bytesOf(10, 1), 'webp')
				await sleep(20)
				await first.put('b', bytesOf(10, 2), 'webp')

				// Read-only, so the start indexes both files and then fails to evict the older one.
				await $`chmod 555 ${dir}`

				const cache = createImageCache({ dir, maxBytes: 15, retryDelayMs: 0 })

				try {
					expect(await failure(cache.size())).toBeInstanceOf(Error)
				} finally {
					await $`chmod 755 ${dir}`
				}

				// Only what is on disk counts: nothing the failed start indexed is counted twice or kept stale.
				expect(await cache.size()).toBe(10)
				expect(await cache.get('a')).toBeNull()
				expect(await cache.get('b')).toEqual({ bytes: bytesOf(10, 2), format: 'webp' })
				expect(await Array.fromAsync(new Glob('*').scan({ cwd: dir }))).toEqual([
					`${nameOf('b')}.webp`,
				])
			},
		)

		it('waits out the retry delay instead of trying again on every call', async () => {
			const blocker = `${dir}/blocker`

			await $`mkdir -p ${dir}`
			await write(blocker, 'not a directory')

			const start = Date.now()

			setSystemTime(start)

			try {
				const cache = createImageCache({
					dir: `${blocker}/cache`,
					maxBytes: 1000,
					retryDelayMs: 1000,
				})

				const error = await failure(cache.size())

				expect(error).toBeInstanceOf(Error)

				await file(blocker).delete()
				setSystemTime(start + 999)

				// Within the delay the failure is served again without another attempt.
				expect(await failure(cache.size())).toBe(error)

				setSystemTime(start + 1000)

				expect(await cache.size()).toBe(0)
				expect(await cache.get('a')).toBeNull()
			} finally {
				setSystemTime()
			}
		})
	})

	describe('a directory shared with other files', () => {
		it('leaves files it did not write alone while it cleans up and evicts its own', async () => {
			await $`mkdir -p ${dir}`

			createDatabase(`${dir}/library.db`)

			// Files an operator left next to the cache, some shaped like its own; each outweighs the limit.
			const unrelated = {
				'upload.tmp': bytesOf(40, 5),
				'notes.txt': bytesOf(40, 6),
				'poster.webp': bytesOf(40, 7),
				'poster.webp.tmp': bytesOf(40, 8),
				[`${nameOf('a').toUpperCase()}.webp`]: bytesOf(40, 9),
				[`${nameOf('a')}.webp.bak`]: bytesOf(40, 10),
			}

			for (const [name, bytes] of Object.entries(unrelated)) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Fixtures are written once, in order.
				await write(`${dir}/${name}`, bytes)
			}

			const databaseBytes = await file(`${dir}/library.db`).bytes()

			// An entry a previous run stored, and a write it never finished.
			await write(`${dir}/${nameOf('kept')}.webp`, bytesOf(10, 1))
			await write(`${dir}/${nameOf('abandoned')}.avif.tmp`, bytesOf(10, 2))

			const cache = createImageCache({ dir, maxBytes: 25 })

			expect(await cache.size()).toBe(10)
			expect(await cache.get('kept')).toEqual({ bytes: bytesOf(10, 1), format: 'webp' })
			expect(await file(`${dir}/${nameOf('abandoned')}.avif.tmp`).exists()).toBe(false)

			await cache.put('b', bytesOf(10, 3), 'webp')
			// Over the limit: the least recently used of the cache's own entries goes, nothing else.
			await cache.put('c', bytesOf(10, 4), 'png')

			expect(await cache.get('kept')).toBeNull()
			expect(await file(`${dir}/${nameOf('kept')}.webp`).exists()).toBe(false)
			expect(await cache.get('b')).toEqual({ bytes: bytesOf(10, 3), format: 'webp' })
			expect(await cache.get('c')).toEqual({ bytes: bytesOf(10, 4), format: 'png' })
			expect(await cache.size()).toBe(20)

			// A restart keeps the cache's entries and still leaves the rest alone.
			const restarted = createImageCache({ dir, maxBytes: 25 })

			expect(await restarted.size()).toBe(20)
			expect(await restarted.get('c')).toEqual({ bytes: bytesOf(10, 4), format: 'png' })

			for (const [name, bytes] of Object.entries(unrelated)) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each check names the file that failed.
				expect(await file(`${dir}/${name}`).bytes()).toEqual(bytes)
			}

			expect(await file(`${dir}/library.db`).bytes()).toEqual(databaseBytes)
			expect(readDatabase(`${dir}/library.db`)).toEqual([{ body: 'keep me' }])
		})

		it('refuses a format it would not recognise as its own after a restart', async () => {
			const cache = createImageCache({ dir, maxBytes: 1000 })

			const error = await failure(cache.put('a', bytesOf(10), '../escape'))

			expect(error?.message).toBe('Unsupported image cache format: ../escape')
			expect(await cache.size()).toBe(0)
		})
	})
})

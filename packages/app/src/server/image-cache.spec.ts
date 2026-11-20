import { $, file, Glob, sleep, write } from 'bun'
import { afterEach, describe, expect, it } from 'bun:test'

import { createImageCache } from './image-cache'

function bytesOf(length: number, fill = 1) {
	return new Uint8Array(length).fill(fill)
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
			await $`mkdir -p ${dir}`
			await write(`${dir}/abc.webp.tmp`, bytesOf(5))

			const cache = createImageCache({ dir, maxBytes: 1000 })

			expect(await cache.size()).toBe(0)
			expect(await file(`${dir}/abc.webp.tmp`).exists()).toBe(false)
		})
	})
})

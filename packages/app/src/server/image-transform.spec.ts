import { $, sleep } from 'bun'
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'

import { createImageCache } from './image-cache'
import {
	createImageResolver,
	hasOnlyRenderedParams,
	isAllowedTransform,
	transformKey,
} from './image-transform'

const src = 'https://i.ytimg.com/vi/DLOQOUWmRpI/hq720.jpg'

describe('image transforms', () => {
	describe('isAllowedTransform', () => {
		it.each([
			[320, 180],
			[480, 270],
			[640, 360],
			[960, 540],
			[1280, 720],
			[320, 240],
			[480, 360],
			[240, 427],
			[360, 640],
			[480, 853],
			[720, 1280],
		])('accepts a remote %ix%i webp', (width, height) => {
			expect(isAllowedTransform({ src, width, height, format: 'webp' }, { local: false })).toBe(
				true,
			)
		})

		it('treats the null quality parseURL reports for a missing q as absent', () => {
			expect(
				isAllowedTransform(
					{ src, width: 320, height: 180, format: 'webp', quality: null },
					{ local: false },
				),
			).toBe(true)
		})

		it('accepts a known width without a height', () => {
			expect(isAllowedTransform({ src, width: 640, format: 'webp' }, { local: false })).toBe(true)
		})

		it.each([
			['an unknown width', { width: 333, height: 187, format: 'webp' }],
			['a known width with a mismatched height', { width: 320, height: 181, format: 'webp' }],
			['a 4:3 height at a width only used at 16:9', { width: 960, height: 720, format: 'webp' }],
			['another format', { width: 320, height: 180, format: 'avif' }],
			['no format', { width: 320, height: 180 }],
			['a quality', { width: 320, height: 180, format: 'webp', quality: 80 }],
			['no width', { height: 180, format: 'webp' }],
			['the banner size for a remote image', { width: 2560, height: 427, format: 'webp' }],
		])('rejects %s', (_name, transform) => {
			expect(isAllowedTransform({ src, ...transform }, { local: false })).toBe(false)
		})

		it('accepts only the banner size for a local image', () => {
			const local = { src: '/img/usr/abc=w2560', format: 'webp' }

			expect(isAllowedTransform({ ...local, width: 2560, height: 427 }, { local: true })).toBe(true)
			expect(isAllowedTransform({ ...local, width: 320, height: 180 }, { local: true })).toBe(false)
		})
	})

	describe('hasOnlyRenderedParams', () => {
		it('accepts the parameters Astro renders', () => {
			expect(hasOnlyRenderedParams(new URLSearchParams('href=x&w=320&h=180&f=webp'))).toBe(true)
		})

		it.each(['q=10', 'fit=fill', 'position=top', 'background=red'])('rejects %s', (query) => {
			expect(hasOnlyRenderedParams(new URLSearchParams(`href=x&w=320&f=webp&${query}`))).toBe(false)
		})
	})

	describe('transformKey', () => {
		it('is the same for the same transform and differs in any field', () => {
			const base = { src, width: 320, height: 180, format: 'webp' }

			expect(transformKey(base)).toBe(transformKey({ ...base }))
			expect(transformKey(base)).toBe(`${src}|320|180|webp|`)

			const others = [
				{ ...base, src: `${src}?x` },
				{ ...base, width: 480 },
				{ ...base, height: 270 },
				{ ...base, format: 'avif' },
				{ ...base, quality: 80 },
			]

			expect(new Set([base, ...others].map((transform) => transformKey(transform))).size).toBe(6)
		})
	})

	describe('createImageResolver', () => {
		const dir = `/tmp/image-transform-${crypto.randomUUID()}`

		afterEach(async () => {
			await $`rm -rf ${dir}`
		})

		it('produces once and serves the cache afterwards', async () => {
			const resolver = createImageResolver(createImageCache({ dir, maxBytes: 1000 }))
			let calls = 0

			async function produce() {
				calls += 1
				await Promise.resolve()

				return { bytes: new Uint8Array([1, 2, 3]), format: 'webp' }
			}

			const first = await resolver.resolve('key', produce)
			const second = await resolver.resolve('key', produce)

			expect(calls).toBe(1)
			expect(second).toEqual(first)
			expect(second).toEqual({ bytes: new Uint8Array([1, 2, 3]), format: 'webp' })
		})

		it('shares one production between concurrent requests for the same key', async () => {
			const resolver = createImageResolver(createImageCache({ dir, maxBytes: 1000 }))
			let calls = 0

			async function produce() {
				calls += 1
				await sleep(10)

				return { bytes: new Uint8Array([9]), format: 'webp' }
			}

			const results = await Promise.all([
				resolver.resolve('key', produce),
				resolver.resolve('key', produce),
				resolver.resolve('key', produce),
			])

			expect(calls).toBe(1)
			const expected = { bytes: new Uint8Array([9]), format: 'webp' }

			expect(results).toEqual([expected, expected, expected])
		})

		it('produces every time, still once per key at a time, without a cache', async () => {
			const resolver = createImageResolver(null)
			let calls = 0

			async function produce() {
				calls += 1
				await sleep(10)

				return { bytes: new Uint8Array([7]), format: 'webp' }
			}

			const concurrent = await Promise.all([
				resolver.resolve('key', produce),
				resolver.resolve('key', produce),
			])

			const later = await resolver.resolve('key', produce)

			expect(calls).toBe(2)
			expect([...concurrent, later]).toEqual([
				{ bytes: new Uint8Array([7]), format: 'webp' },
				{ bytes: new Uint8Array([7]), format: 'webp' },
				{ bytes: new Uint8Array([7]), format: 'webp' },
			])
			expect(existsSync(dir)).toBe(false)
		})

		it('does not cache a failed production and lets the next request retry', async () => {
			const resolver = createImageResolver(createImageCache({ dir, maxBytes: 1000 }))

			const failed = await resolver.resolve('key', async () => {
				await Promise.resolve()

				return null
			})

			expect(failed).toBeNull()

			const retried = await resolver.resolve('key', async () => {
				await Promise.resolve()

				return { bytes: new Uint8Array([5]), format: 'webp' }
			})

			expect(retried).toEqual({ bytes: new Uint8Array([5]), format: 'webp' })
		})
	})
})

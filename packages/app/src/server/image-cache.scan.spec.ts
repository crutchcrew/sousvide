import { $, type BunFile, CryptoHasher, file, Glob, sleep, write } from 'bun'
import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { readdirSync } from 'node:fs'
import { unlink, utimes } from 'node:fs/promises'

import { createImageCache } from './image-cache'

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

describe('the scan an image cache starts with', () => {
	const dir = `/tmp/image-cache-scan-${crypto.randomUUID()}`
	// More than the 32 files a start inspects at once.
	const names = Array.from({ length: 100 }, (_, position) => nameOf(`key-${position}`))

	/** Stores a one-byte file for each path, all with the same modification time. */
	async function store(paths: string[]) {
		await $`mkdir -p ${dir}`
		await Promise.all(
			paths.map(async (path) => {
				await write(`${dir}/${path}`, 'x')
				await utimes(`${dir}/${path}`, 1000, 1000)
			}),
		)
	}

	afterEach(async () => {
		await $`rm -rf ${dir}`
	})

	it('indexes every file and evicts those of the same age in the order they are listed', async () => {
		await store(names.map((name) => `${name}.webp`))

		const listed = await Array.fromAsync(new Glob('*').scan({ cwd: dir }))

		expect(await createImageCache({ dir, maxBytes: 100 }).size()).toBe(100)
		expect(await createImageCache({ dir, maxBytes: 40 }).size()).toBe(40)
		expect(readdirSync(dir).toSorted()).toEqual(listed.slice(60).toSorted())
	})

	it('fails on a file that vanished only once its batch is done, then recovers', async () => {
		const unfinished = names.slice(0, 50).map((name) => `${name}.webp.tmp`)

		await store([`${nameOf('kept')}.webp`, ...unfinished])

		using scan = spyOn(Glob.prototype, 'scan')

		// Listed first, and gone by the time the cache looks at it.
		scan.mockImplementationOnce(async function* listing() {
			yield `${nameOf('vanished')}.webp`
			yield* unfinished
		})

		// oxlint-disable-next-line typescript/no-unsafe-assignment -- The prototype of a file is typed as any.
		const files: BunFile = Object.getPrototypeOf(file(dir))
		using remove = spyOn(files, 'delete')

		// Slower than the failure, so a scan that didn't wait for it would leave the files behind.
		remove.mockImplementation(async function slowly(this: BunFile) {
			await sleep(20)
			await unlink(this.name ?? '')
		})

		const cache = createImageCache({ dir, maxBytes: 100, retryDelayMs: 0 })

		expect(await failure(cache.size())).toMatchObject({ code: 'ENOENT' })

		// The other 31 files of the first batch are deleted, and no later batch started.
		expect(remove).toHaveBeenCalledTimes(31)
		expect(readdirSync(dir)).toHaveLength(1 + unfinished.length - 31)

		expect(await cache.size()).toBe(1)
		expect(readdirSync(dir)).toEqual([`${nameOf('kept')}.webp`])
	})
})

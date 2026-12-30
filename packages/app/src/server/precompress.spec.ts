import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

import { precompress } from './precompress'

describe('precompress', () => {
	it('compresses eligible files and leaves short and other files alone', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'precompress space-'))

		try {
			const body = 'hello world '.repeat(1000)
			await Promise.all(
				['app.js', 'app.css', 'app.svg', 'image.png'].map(async (name) =>
					writeFile(join(directory, name), body),
				),
			)
			await writeFile(join(directory, 'small.js'), 'small')
			await writeFile(join(directory, 'noise.js'), randomBytes(1024))
			await mkdir(join(directory, 'nested.js'))
			await writeFile(join(directory, 'nested.js', 'child.css'), 'x'.repeat(1024))
			expect(await precompress(pathToFileURL(`${directory}/`))).toBe(4)

			await Promise.all(
				['app.js', 'app.css', 'app.svg'].map(async (name) => {
					const [br, gz] = await Promise.all([
						readFile(join(directory, `${name}.br`)),
						readFile(join(directory, `${name}.gz`)),
					])

					expect(brotliDecompressSync(br).toString()).toBe(body)
					expect(gunzipSync(gz).toString()).toBe(body)
				}),
			)
			await expect(readFile(join(directory, 'small.js.br'))).rejects.toThrow()
			await expect(readFile(join(directory, 'image.png.br'))).rejects.toThrow()
			await expect(readFile(join(directory, 'noise.js.br'))).rejects.toThrow()
			await expect(readFile(join(directory, 'noise.js.gz'))).rejects.toThrow()
			expect(await readFile(join(directory, 'nested.js', 'child.css.br'))).toBeDefined()
		} finally {
			await rm(directory, { recursive: true, force: true })
		}
	})
})

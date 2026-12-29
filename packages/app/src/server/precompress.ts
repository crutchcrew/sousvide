import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

import type { AstroIntegration } from 'astro'

const brotli = promisify(brotliCompress)

const gz = promisify(gzip)

export async function precompress(directory: URL): Promise<number> {
	const files = await readdir(directory, { recursive: true, withFileTypes: true })

	const counts = await Promise.all(
		files.map(async (entry) => {
			const { name } = entry

			if (!entry.isFile() || !/\.(?:js|css|svg)$/u.test(name)) {
				return 0
			}

			const path = pathToFileURL(join(entry.parentPath, name))
			const original = await readFile(path)

			if (original.length < 1024) {
				return 0
			}

			const variants = await Promise.all([
				brotli(original, {
					params: {
						[constants.BROTLI_PARAM_QUALITY]: 11,
						[constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
						[constants.BROTLI_PARAM_SIZE_HINT]: original.length,
					},
				}),
				gz(original, { level: 9 }),
			])

			await Promise.all(
				variants.map(async (bytes, index) => {
					if (bytes.length < original.length) {
						await writeFile(new URL(`${path.href}.${index === 0 ? 'br' : 'gz'}`), bytes)
					}
				}),
			)

			return variants.some((bytes) => bytes.length < original.length) ? 1 : 0
		}),
	)

	return counts.reduce<number>((sum, count) => sum + count, 0)
}

/** Writes `.br` and `.gz` files next to the built scripts and styles, for `precompressed-assets.ts` to serve. */
export function precompressAssets(): AstroIntegration {
	let assets: URL

	return {
		name: 'precompress-assets',
		hooks: {
			'astro:config:done': ({ config }) => {
				assets = new URL(`${config.build.assets}/`, config.build.client)
			},
			'astro:build:done': async ({ logger }) => {
				const count = await precompress(assets)
				logger.info(`Precompressed ${count} static assets with brotli and gzip`)
			},
		},
	}
}

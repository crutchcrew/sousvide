import { readdir } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { acceptEncoding, type ContentCoding } from './accept-encoding'

const TYPES = new Map([
	['js', 'text/javascript; charset=utf-8'],
	['css', 'text/css; charset=utf-8'],
	['svg', 'image/svg+xml'],
])

const PRECONDITIONS = ['if-match', 'if-unmodified-since', 'range'] as const

interface Asset {
	type: string
	variants: ContentCoding[]
}

/**
 * The Node adapter answers `/_astro/` itself, uncompressed and before the middleware. The returned function
 * runs ahead of it and points a request at the `.br` or `.gz` file the build wrote, so the adapter still
 * handles ETag, 304 and Cache-Control.
 */
export async function loadPrecompressedAssets(directory: URL, prefix: string) {
	const assets = new Map<string, Asset>()

	let files: string[]

	try {
		files = await readdir(directory, { recursive: true })
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
			throw error
		}

		files = []
	}

	const available = new Set(files)

	for (const name of files) {
		const extension = name.split('.').at(-1) ?? ''
		const type = TYPES.get(extension)

		if (type === undefined) {
			continue
		}

		const variants = (['br', 'gzip'] as const).filter((coding) =>
			available.has(`${name}.${coding === 'br' ? 'br' : 'gz'}`),
		)

		if (variants.length > 0) {
			assets.set(`${prefix}${name}`, { type, variants })
		}
	}

	return (request: IncomingMessage, response: ServerResponse): void => {
		if (request.method !== 'GET' && request.method !== 'HEAD') {
			return
		}

		const url = request.url ?? ''
		const query = url.indexOf('?')
		const path = query === -1 ? url : url.slice(0, query)
		const asset = assets.get(path)

		if (asset === undefined) {
			return
		}

		response.setHeader('Vary', 'Accept-Encoding')

		// Requests that can fail with 412 or 416 get the plain file: the error would carry the Content-Encoding set here.
		if (PRECONDITIONS.some((name) => request.headers[name] !== undefined)) {
			return
		}

		const coding = acceptEncoding(request.headers['accept-encoding'], asset.variants)

		if (coding === undefined) {
			return
		}

		response.setHeader('Content-Encoding', coding)
		response.setHeader('Content-Type', asset.type)
		request.url = `${path}.${coding === 'br' ? 'br' : 'gz'}${query === -1 ? '' : url.slice(query)}`
	}
}

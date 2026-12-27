import { Readable } from 'node:stream'
import { constants, createBrotliCompress } from 'node:zlib'

import { acceptEncoding } from './accept-encoding'

/*
 * Response compression for dynamic routes. Pages and JSON compress roughly tenfold, while the
 * byte-relay routes below carry media that is already compressed, so gzip would only cost CPU.
 */

const MINIMUM_LENGTH = 1024

const UNCOMPRESSED_STATUSES = new Set([101, 204, 205, 206, 304])

const UNCOMPRESSED_PREFIXES = ['/player/proxy/', '/img/', '/vi/', '/ggpht/', '/sb/', '/avatars/']

/* Health probes answer with a few bytes and no Content-Length: the gzip header alone would triple them. */
const UNCOMPRESSED_PATHS = new Set(['/_image', '/healthz', '/readyz'])

const COMPRESSIBLE_TYPES = new Set([
	'application/json',
	'application/javascript',
	'application/xml',
	'image/svg+xml',
	'application/manifest+json',
])

function isCompressibleType(contentType: string | null): boolean {
	if (contentType === null) {
		return false
	}

	const [type = ''] = contentType.split(';')
	const mediaType = type.trim().toLowerCase()

	return (
		mediaType.startsWith('text/') ||
		COMPRESSIBLE_TYPES.has(mediaType) ||
		mediaType.endsWith('+json') ||
		mediaType.endsWith('+xml')
	)
}

function varyWithAcceptEncoding(headers: Headers): void {
	const vary = headers.get('Vary')

	if (vary === null) {
		headers.set('Vary', 'Accept-Encoding')

		return
	}

	const fields = new Set(vary.split(',').map((field) => field.trim().toLowerCase()))

	if (!fields.has('*') && !fields.has('accept-encoding')) {
		headers.set('Vary', `${vary}, Accept-Encoding`)
	}
}

function shouldCompress(request: Request, response: Response, pathname: string): boolean {
	if (
		request.method !== 'GET' ||
		response.body === null ||
		UNCOMPRESSED_STATUSES.has(response.status) ||
		response.headers.has('Content-Encoding') ||
		!isCompressibleType(response.headers.get('Content-Type')) ||
		UNCOMPRESSED_PATHS.has(pathname) ||
		UNCOMPRESSED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
	) {
		return false
	}

	const length = response.headers.get('Content-Length')

	if (length !== null && Number(length) < MINIMUM_LENGTH) {
		return false
	}

	return true
}

/** Compress as a stream, preserving chunk delivery and cancellation. */
export function compressResponse(request: Request, response: Response, pathname: string): Response {
	const coding = acceptEncoding(request.headers.get('Accept-Encoding'))

	if (
		coding === undefined ||
		!shouldCompress(request, response, pathname) ||
		response.body === null
	) {
		return response
	}

	const headers = new Headers(response.headers)
	headers.delete('Content-Length')
	headers.set('Content-Encoding', coding)
	varyWithAcceptEncoding(headers)

	const body =
		coding === 'gzip'
			? response.body.pipeThrough(new CompressionStream('gzip'))
			: brotliBody(response.body)

	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	})
}

/* `CompressionStream('brotli')` neither takes a quality nor flushes, so a streamed page would arrive all at once. */
function brotliBody(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
	const reader = body.getReader()

	const source = Readable.from(
		{
			[Symbol.asyncIterator]() {
				return {
					async next() {
						const chunk = await reader.read()

						return { done: chunk.done, value: chunk.value }
					},
				}
			},
		},
		{ objectMode: false },
	)

	const compressor = createBrotliCompress({
		params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
		flush: constants.BROTLI_OPERATION_FLUSH,
	})

	source.on('error', (error) => {
		compressor.destroy(error)
	})
	const iterator = source.pipe(compressor)[Symbol.asyncIterator]()

	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const chunk = await iterator.next()

				if (chunk.done === true) {
					controller.close()
				} else if (chunk.value instanceof Uint8Array) {
					controller.enqueue(chunk.value)
				} else {
					controller.error(new TypeError('Expected compressed bytes'))
				}
			} catch (error) {
				controller.error(error)
			}
		},
		async cancel(reason) {
			compressor.destroy()
			source.destroy()
			await reader.cancel(reason)
		},
	})
}

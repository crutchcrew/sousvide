import { sleep } from 'bun'
import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { brotliDecompressSync, constants } from 'node:zlib'

import { compressResponse } from './compression'

const BODY = 'x'.repeat(4096)

function page(headers: Record<string, string> = {}, init: ResponseInit = {}): Response {
	return new Response(BODY, {
		headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers },
		...init,
	})
}

function get(acceptEncoding: string | null = 'gzip', method = 'GET'): Request {
	return new Request('http://localhost/feed', {
		method,
		headers: acceptEncoding === null ? {} : { 'Accept-Encoding': acceptEncoding },
	})
}

describe('compressResponse', () => {
	it('round trips brotli', async () => {
		const response = compressResponse(get('br'), page(), '/feed')
		expect(response.headers.get('Content-Encoding')).toBe('br')
		expect(brotliDecompressSync(await response.bytes()).toString()).toBe(BODY)
	})

	it('delivers an early brotli chunk and cancels the source', async () => {
		const cancelled = Promise.withResolvers<true>()

		const source = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(BODY))
			},
			cancel() {
				cancelled.resolve(true)
			},
		})

		const response = compressResponse(
			get('br'),
			new Response(source, { headers: { 'Content-Type': 'text/html' } }),
			'/feed',
		)

		const reader = response.body?.getReader()
		const chunk = await reader?.read()
		const bytes = chunk?.value

		if (bytes === undefined) {
			throw new Error('Expected an early compressed chunk')
		}

		expect(
			brotliDecompressSync(bytes, { finishFlush: constants.BROTLI_OPERATION_FLUSH }).toString(),
		).toBe(BODY)
		await reader?.cancel()
		expect(await cancelled.promise).toBe(true)
	})

	it('propagates an error after an early chunk', async () => {
		let sourceController: ReadableStreamDefaultController<Uint8Array> | undefined

		const source = new ReadableStream<Uint8Array>({
			start(controller) {
				sourceController = controller
				controller.enqueue(new TextEncoder().encode(BODY))
			},
		})

		const response = compressResponse(
			get('br'),
			new Response(source, { headers: { 'Content-Type': 'text/html' } }),
			'/feed',
		)

		const reader = response.body?.getReader()
		await reader?.read()
		sourceController?.error(new Error('source failed'))
		await expect(reader?.read()).rejects.toThrow('source failed')
	})

	it('limits source reads while the client stops reading', async () => {
		let pulls = 0

		const source = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls += 1
				controller.enqueue(randomBytes(65_536))
			},
		})

		const response = compressResponse(
			get('br'),
			new Response(source, { headers: { 'Content-Type': 'text/html' } }),
			'/feed',
		)

		const reader = response.body?.getReader()
		await reader?.read()
		await sleep(20)
		expect(pulls).toBeLessThan(20)
		await reader?.cancel()
	})

	describe('when compression applies', () => {
		it.each([
			['text/html; charset=utf-8'],
			['text/plain'],
			['application/json'],
			['application/javascript'],
			['application/xml'],
			['image/svg+xml'],
			['application/manifest+json'],
			['application/vnd.api+json'],
			['application/atom+xml'],
		])('compresses %s', (contentType) => {
			const response = compressResponse(get(), page({ 'Content-Type': contentType }), '/feed')

			expect(response.headers.get('Content-Encoding')).toBe('gzip')
		})

		it.each(['gzip', 'gzip;q=1.0', 'deflate, gzip'])(
			'accepts Accept-Encoding %j',
			(acceptEncoding) => {
				const response = compressResponse(get(acceptEncoding), page(), '/feed')

				expect(response.headers.get('Content-Encoding')).toBe('gzip')
			},
		)

		it('compresses a response whose Content-Length reaches the minimum', () => {
			const response = compressResponse(get(), page({ 'Content-Length': '1024' }), '/feed')

			expect(response.headers.get('Content-Encoding')).toBe('gzip')
		})
	})

	describe('when the response stays as it is', () => {
		it.each([
			{ name: 'a POST request', request: get('gzip', 'POST'), response: page(), pathname: '/feed' },
			{ name: 'a HEAD request', request: get('gzip', 'HEAD'), response: page(), pathname: '/feed' },
			{ name: 'no Accept-Encoding', request: get(null), response: page(), pathname: '/feed' },
			{
				name: 'an Accept-Encoding without gzip',
				request: get('deflate'),
				response: page(),
				pathname: '/feed',
			},
			{
				name: 'gzip refused with q=0',
				request: get('gzip;q=0'),
				response: page(),
				pathname: '/feed',
			},
			{
				name: 'gzip refused with q=0 despite a wildcard',
				request: get('gzip;q=0, br;q=0, *'),
				response: page(),
				pathname: '/feed',
			},
			{
				name: 'a wildcard refused with q=0',
				request: get('*;q=0'),
				response: page(),
				pathname: '/feed',
			},
			{
				name: 'a null body',
				request: get(),
				response: new Response(null, { headers: { 'Content-Type': 'text/html' } }),
				pathname: '/feed',
			},
			{
				name: 'an existing Content-Encoding',
				request: get(),
				response: page({ 'Content-Encoding': 'br' }),
				pathname: '/feed',
			},
			{ name: 'no Content-Type', request: get(), response: new Response(BODY), pathname: '/feed' },
			{
				name: 'an image',
				request: get(),
				response: page({ 'Content-Type': 'image/webp' }),
				pathname: '/feed',
			},
			{
				name: 'a binary stream',
				request: get(),
				response: page({ 'Content-Type': 'application/octet-stream' }),
				pathname: '/feed',
			},
			{
				name: 'a short Content-Length',
				request: get(),
				response: page({ 'Content-Length': '1023' }),
				pathname: '/feed',
			},
			{
				name: 'a player proxy path',
				request: get(),
				response: page(),
				pathname: '/player/proxy/video',
			},
			{ name: 'an image path', request: get(), response: page(), pathname: '/img/abc/maxres.webp' },
			{ name: 'a thumbnail path', request: get(), response: page(), pathname: '/vi/abc/hq.jpg' },
			{ name: 'an avatar relay path', request: get(), response: page(), pathname: '/ggpht/abc' },
			{ name: 'a storyboard path', request: get(), response: page(), pathname: '/sb/abc' },
			{
				name: 'an uploaded avatar path',
				request: get(),
				response: page(),
				pathname: '/avatars/user/etag.webp',
			},
			{ name: 'the image endpoint', request: get(), response: page(), pathname: '/_image' },
			{ name: 'the liveness probe', request: get(), response: page(), pathname: '/healthz' },
			{ name: 'the readiness probe', request: get(), response: page(), pathname: '/readyz' },
		])('returns the original for $name', ({ request, response, pathname }) => {
			expect(compressResponse(request, response, pathname)).toBe(response)
		})

		it('returns the original for a partial response', () => {
			const response = page({}, { status: 206 })

			expect(compressResponse(get(), response, '/feed')).toBe(response)
		})
	})

	describe('headers', () => {
		it('replaces Content-Length with Content-Encoding and keeps the rest', () => {
			const response = compressResponse(
				get(),
				page({ 'Content-Length': `${BODY.length}`, 'Cache-Control': 'no-store' }, { status: 201 }),
				'/feed',
			)

			expect(response.status).toBe(201)
			expect(response.headers.has('Content-Length')).toBe(false)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
		})

		it.each([
			[null, 'Accept-Encoding'],
			['Cookie', 'Cookie, Accept-Encoding'],
			['Accept-Encoding', 'Accept-Encoding'],
			['accept-encoding, Cookie', 'accept-encoding, Cookie'],
			['*', '*'],
		])('turns Vary %j into %j', (vary, expected) => {
			const response = compressResponse(get(), page(vary === null ? {} : { Vary: vary }), '/feed')

			expect(response.headers.get('Vary')).toBe(expected)
		})
	})

	describe('body', () => {
		it('streams a multi-chunk body that decompresses to the original text', async () => {
			const chunks = Array.from({ length: 50 }, (_, index) => `<p>chunk ${index}</p>`.repeat(20))
			const encoder = new TextEncoder()

			const source = new ReadableStream<Uint8Array>({
				start(controller) {
					for (const chunk of chunks) {
						controller.enqueue(encoder.encode(chunk))
					}

					controller.close()
				},
			})

			const response = compressResponse(
				get(),
				new Response(source, { headers: { 'Content-Type': 'text/html' } }),
				'/feed',
			)

			const decompressed = response.body?.pipeThrough(new DecompressionStream('gzip'))
			const text = await new Response(decompressed).text()

			expect(text).toBe(chunks.join(''))
		})
	})
})

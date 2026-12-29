import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { loadPrecompressedAssets } from './precompressed-assets'

describe('precompressed assets', () => {
	it('rewrites known GET and HEAD assets, preserving queries and identity clients', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'asset-'))

		try {
			await Promise.all(
				['app.js', 'app.js.br', 'app.js.gz'].map(async (name) =>
					writeFile(join(directory, name), 'bytes'),
				),
			)
			const rewrite = await loadPrecompressedAssets(pathToFileURL(`${directory}/`), '/_astro/')

			for (const [method, url, encoding, expected] of [
				['GET', '/_astro/app.js', 'br', '/_astro/app.js.br'],
				['HEAD', '/_astro/app.js?v=1', 'gzip', '/_astro/app.js.gz?v=1'],
				['GET', '/_astro/app.js', '', '/_astro/app.js'],
				['POST', '/_astro/app.js', 'br', '/_astro/app.js'],
				['GET', '/_astro/unknown.js', 'br', '/_astro/unknown.js'],
				['GET', '/_astro/%61pp.js', 'br', '/_astro/%61pp.js'],
			]) {
				const request = new IncomingMessage(new Socket())
				request.method = method
				request.url = url
				request.headers['accept-encoding'] = encoding
				const response = new ServerResponse(request)
				rewrite(request, response)
				expect(request.url).toBe(expected)

				if ((method === 'GET' || method === 'HEAD') && url === '/_astro/app.js') {
					expect(response.getHeader('Vary')).toBe('Accept-Encoding')
				}

				if (encoding === '') {
					expect(response.hasHeader('Content-Encoding')).toBe(false)
				}

				if (expected.includes('.js.')) {
					expect(response.getHeader('Content-Type')).toBe('text/javascript; charset=utf-8')
					expect(response.getHeader('Vary')).toBe('Accept-Encoding')
				}
			}
		} finally {
			await rm(directory, { recursive: true, force: true })
		}
	})

	it.each(['if-match', 'if-unmodified-since', 'range'] as const)(
		'leaves a request with %s to the plain file, as its error has no encoded body',
		async (header) => {
			const directory = await mkdtemp(join(tmpdir(), 'asset-'))

			try {
				await Promise.all(
					['app.js', 'app.js.br'].map(async (name) => writeFile(join(directory, name), 'bytes')),
				)
				const rewrite = await loadPrecompressedAssets(pathToFileURL(`${directory}/`), '/_astro/')
				const request = new IncomingMessage(new Socket())
				request.method = 'GET'
				request.url = '/_astro/app.js'
				request.headers['accept-encoding'] = 'br'
				request.headers[header] = 'x'
				const response = new ServerResponse(request)
				rewrite(request, response)

				expect(request.url).toBe('/_astro/app.js')
				expect(response.hasHeader('Content-Encoding')).toBe(false)
				expect(response.getHeader('Vary')).toBe('Accept-Encoding')
			} finally {
				await rm(directory, { recursive: true, force: true })
			}
		},
	)

	it('accepts a missing directory', async () => {
		await expect(
			loadPrecompressedAssets(new URL('file:///nonexistent-assets/'), '/_astro/'),
		).resolves.toBeFunction()
	})
})

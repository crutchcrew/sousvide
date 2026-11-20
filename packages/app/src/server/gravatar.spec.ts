import { CryptoHasher } from 'bun'
import { describe, expect, it } from 'bun:test'

import sharp from 'sharp'

import { fetchGravatar, gravatarUrl } from './gravatar'
import { HttpError } from './http'
import { createRateLimiter, LIMITS } from './limits'

/** A stand-in for `fetch` that answers from `handle` and records every URL it was asked for. */
function fetcher(handle: (url: URL, init: RequestInit) => Response) {
	const calls: URL[] = []

	return {
		calls,
		fetch: async (url: URL, init: RequestInit) => {
			calls.push(url)
			const response = await Promise.resolve(handle(url, init))

			return response
		},
	}
}

function redirect(location: string): Response {
	return new Response(null, { status: 302, headers: { Location: location } })
}

async function rejection(fetchFn: Parameters<typeof fetchGravatar>[1]): Promise<HttpError> {
	try {
		await fetchGravatar('someone@example.com', fetchFn)
	} catch (error) {
		if (error instanceof HttpError) {
			return error
		}

		throw error
	}

	throw new Error('fetchGravatar accepted the response')
}

describe('gravatar', () => {
	describe('gravatarUrl', () => {
		it('hashes the trimmed, lowercased email with SHA-256 and asks for a 404 placeholder', () => {
			const expected = new CryptoHasher('sha256').update('test@example.com').digest('hex')
			const url = gravatarUrl('  Test@Example.COM\n')

			expect(url.origin).toBe('https://gravatar.com')
			expect(url.pathname).toBe(`/avatar/${expected}`)
			expect(url.searchParams.get('d')).toBe('404')
			expect(url.searchParams.get('s')).toBe('256')
		})
	})

	describe('fetchGravatar', () => {
		it('a 404 means there is no Gravatar for the email', async () => {
			const error = await rejection(fetcher(() => new Response(null, { status: 404 })).fetch)

			expect(error).toMatchObject({ status: 404, code: 'NO_GRAVATAR' })
		})

		it('follows a redirect to another gravatar.com host by hand', async () => {
			const png = await sharp({
				create: { width: 300, height: 200, channels: 3, background: '#2a9d8f' },
			})
				.png()
				.toBuffer()

			const { fetch, calls } = fetcher((url, init) => {
				expect(init.redirect).toBe('manual')

				return url.hostname === 'gravatar.com'
					? redirect('https://secure.gravatar.com/avatar/abc?s=256')
					: new Response(png)
			})

			const bytes = await fetchGravatar('someone@example.com', fetch)

			expect(bytes).toEqual(new Uint8Array(png))
			expect(calls.map((url) => url.hostname)).toEqual(['gravatar.com', 'secure.gravatar.com'])
		})

		it.each([
			'https://evil.example/avatar',
			'https://gravatar.com.evil.example/avatar',
			'https://notgravatar.com/avatar',
			'http://gravatar.com/avatar',
			'ftp://gravatar.com/avatar',
		])('never follows a redirect to %s', async (location) => {
			const { fetch, calls } = fetcher(() => redirect(location))

			const error = await rejection(fetch)

			expect(error).toMatchObject({ status: 502, code: 'GRAVATAR_UNAVAILABLE' })
			expect(calls).toHaveLength(1)
		})

		it('gives up after three redirects', async () => {
			const { fetch, calls } = fetcher(() => redirect('https://gravatar.com/avatar/again'))

			const error = await rejection(fetch)

			expect(error).toMatchObject({ status: 502, code: 'GRAVATAR_UNAVAILABLE' })
			expect(calls).toHaveLength(4)
		})

		it('stops reading past 2 MB and cancels the download', async () => {
			let cancelled = false
			let sent = 0

			const endless = new ReadableStream<Uint8Array>({
				pull(controller) {
					sent += 256 * 1024
					controller.enqueue(new Uint8Array(256 * 1024))
				},
				cancel() {
					cancelled = true
				},
			})

			const error = await rejection(fetcher(() => new Response(endless)).fetch)

			expect(error).toMatchObject({ status: 400, code: 'IMAGE_TOO_LARGE' })
			expect(cancelled).toBe(true)
			expect(sent).toBeLessThan(3 * 1024 * 1024)
		})

		it('a refused connection or a server error is a 502', async () => {
			const refused = fetcher(() => {
				throw new TypeError('ECONNREFUSED')
			})

			const serverError = fetcher(() => new Response(null, { status: 500 }))

			expect(await rejection(refused.fetch)).toMatchObject({
				status: 502,
				code: 'GRAVATAR_UNAVAILABLE',
			})
			expect(await rejection(serverError.fetch)).toMatchObject({
				status: 502,
				code: 'GRAVATAR_UNAVAILABLE',
			})
		})
	})

	describe('LIMITS.gravatarImport', () => {
		it('allows 10 imports, then asks to wait for the next token (6 minutes)', () => {
			const limiter = createRateLimiter(() => 0)

			for (let index = 0; index < 10; index += 1) {
				expect(limiter.take('user:a:gravatar', LIMITS.gravatarImport, 'user:a')).toEqual({
					allowed: true,
				})
			}

			expect(limiter.take('user:a:gravatar', LIMITS.gravatarImport, 'user:a')).toEqual({
				allowed: false,
				retryAfter: 360,
			})
		})
	})
})

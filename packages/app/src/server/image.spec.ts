import { afterEach, beforeEach, describe, expect, it, jest, spyOn, type Mock } from 'bun:test'

import { stubFetch } from '#tests/helpers/proxy-rotation'

import { proxyImage } from './image'

const upstream = new URL('https://i.ytimg.com/vi/abc/hq.jpg')

describe('proxyImage', () => {
	let fetchSpy: Mock<typeof fetch>

	beforeEach(() => {
		fetchSpy = spyOn(globalThis, 'fetch')
	})

	afterEach(() => {
		fetchSpy.mockRestore()
	})

	function respondWith(contentType: string, status = 200): void {
		fetchSpy.mockResolvedValue(
			new Response('data', { status, headers: { 'content-type': contentType } }),
		)
	}

	it('streams raster images with a locked-down CSP and nosniff', async () => {
		for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']) {
			respondWith(type)

			// oxlint-disable-next-line eslint/no-await-in-loop -- one mocked response per type
			const response = await proxyImage(upstream)

			expect(response.status).toBe(200)
			expect(response.headers.get('content-type')).toBe(type)
			expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
			expect(response.headers.get('x-content-type-options')).toBe('nosniff')
		}
	})

	it('rejects SVG, HTML and a missing content type with 502', async () => {
		for (const type of ['image/svg+xml', 'text/html', 'image/svg+xml; charset=utf-8', '']) {
			respondWith(type)

			// oxlint-disable-next-line eslint/no-await-in-loop -- one mocked response per type
			const response = await proxyImage(upstream)

			expect(response.status).toBe(502)
		}
	})

	it('maps an upstream 404 to 404 and other failures to 502', async () => {
		respondWith('image/jpeg', 404)

		const missing = await proxyImage(upstream)

		respondWith('image/jpeg', 500)

		const failed = await proxyImage(upstream)

		expect([missing.status, failed.status]).toEqual([404, 502])
	})

	it('serves the picture when the first request for it stalls', async () => {
		jest.useFakeTimers()

		try {
			respondWith('image/jpeg')
			fetchSpy.mockImplementationOnce(
				stubFetch(async () => Promise.withResolvers<Response>().promise),
			)
			const answer = proxyImage(upstream)

			// Lets the first request go out before the clock moves.
			await Promise.resolve()
			await Promise.resolve()
			jest.advanceTimersByTime(2000)

			const response = await answer
			expect(response.status).toBe(200)
			expect(fetchSpy).toHaveBeenCalledTimes(2)
		} finally {
			jest.useRealTimers()
		}
	})
})

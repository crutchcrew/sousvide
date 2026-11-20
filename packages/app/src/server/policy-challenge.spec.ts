import { describe, expect, it } from 'bun:test'

import { anonymousDenial } from './policy'

function denial(path: string, authorization?: string): Response | null {
	const url = new URL(`http://localhost${path}`)
	const headers = authorization === undefined ? undefined : { Authorization: authorization }

	return anonymousDenial({
		request: new Request(url, { headers }),
		url,
		user: null,
		publicMode: false,
	})
}

describe('anonymousDenial challenge', () => {
	describe.each([
		'/api/feed',
		'/img/dQw4w9WgXcQ/mqdefault.jpg',
		'/avatars/u/e.webp',
		'/player/dQw4w9WgXcQ/storyboard/0',
		'/player/proxy/videoplayback',
	])('%s', (path) => {
		it('answers 401 with a plain Bearer challenge', () => {
			const response = denial(path)

			expect({
				status: response?.status,
				challenge: response?.headers.get('WWW-Authenticate'),
			}).toEqual({ status: 401, challenge: 'Bearer realm="sousvide"' })
		})

		it('adds error="invalid_token" when a bearer was sent', () => {
			const response = denial(path, 'Bearer garbage')

			expect(response?.headers.get('WWW-Authenticate')).toBe(
				'Bearer realm="sousvide", error="invalid_token"',
			)
		})
	})

	it('leaves the signed AirPlay path open', () => {
		expect(
			denial(`/player/dQw4w9WgXcQ/airplay/1700000000/${'a'.repeat(43)}/master.m3u8`),
		).toBeNull()
	})

	it('leaves other protected prefixes with the plain 401', () => {
		const response = denial('/partials/shelf', 'Bearer garbage')

		expect({
			status: response?.status,
			challenge: response?.headers.get('WWW-Authenticate'),
		}).toEqual({ status: 401, challenge: null })
	})
})

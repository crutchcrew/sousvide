import { describe, expect, it } from 'bun:test'

import { instanceMediaOptions, mediaOptions, mediaRoute } from './media-http'

const context = {
	request: new Request('https://video.example/videoplayback'),
	url: new URL('https://video.example/videoplayback'),
	params: {},
	locals: { user: null },
	clientAddress: '10.199.1.1',
}

describe('media-http', () => {
	describe('mediaRoute with the Invidious API off', () => {
		it('serves an open route to its handler with CORS headers', async () => {
			const route = mediaRoute('open', () => new Response('video', { status: 206 }))

			const response = await route(context, false, false)

			expect({
				status: response.status,
				body: await response.text(),
				cors: response.headers.get('Access-Control-Allow-Origin'),
			}).toEqual({ status: 206, body: 'video', cors: '*' })
		})

		it('keeps an instance route behind the flag', async () => {
			const route = mediaRoute('instance', () => {
				throw new Error('must not run')
			})

			const response = await route(context, false, true)

			expect(response.status).toBe(404)
			expect(await response.json()).toEqual({ error: 'Not found' })
		})
	})

	describe('mediaRoute with the Invidious API on', () => {
		it('asks anonymous callers of an instance route to sign in in private mode', async () => {
			const route = mediaRoute('instance', () => new Response('manifest'))
			const response = await route(context, true, false)

			expect(response.status).toBe(403)
		})
	})

	describe('mediaOptions', () => {
		it('answers the signed media preflight with 204 whatever the flag says', () => {
			const response = mediaOptions(context)

			expect({
				status: response.status,
				methods: response.headers.get('Access-Control-Allow-Methods'),
			}).toEqual({ status: 204, methods: 'GET, HEAD, OPTIONS' })
		})
	})

	describe('instanceMediaOptions', () => {
		it('answers 404 with the flag off and 204 with it on', () => {
			expect(instanceMediaOptions(context, false).status).toBe(404)
			expect(instanceMediaOptions(context, true).status).toBe(204)
		})
	})
})

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { rotateProxy, stubFetch } from '#tests/helpers/proxy-rotation'

import { cached } from './cache'
import {
	fetchVideoDocument,
	getVideoDocument,
	loadVideoDocument,
	type VideoDocument,
} from './video-document'
import * as rotation from './youtube-proxy-rotation'

const VIDEO_ID = 'dQw4w9WgXcQ'

async function documentWith(status: string, reason?: string): Promise<VideoDocument> {
	return fetchVideoDocument(
		VIDEO_ID,
		async (path) =>
			path === '/player' ? { player: { playabilityStatus: { status, reason } } } : { next: {} },
		{ probe: async () => 'unknown', loadInfo: async () => null },
	)
}

const blocked = await documentWith('LOGIN_REQUIRED', 'Sign in to confirm you’re not a bot')

const playable = await documentWith('OK')

describe('the video document and the bot check', () => {
	afterEach(() => {
		spyOn(rotation, 'requestProxyRotation').mockRestore()
		spyOn(globalThis, 'fetch').mockRestore()
	})

	it('asks once more from a new address', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)
		const load = mock(async () => playable).mockResolvedValueOnce(blocked)

		expect(await loadVideoDocument(VIDEO_ID, load)).toBe(playable)
		expect(load).toHaveBeenCalledTimes(2)
		expect(request).toHaveBeenCalledTimes(1)
	})

	it('asks once more without a rotation of its own when one ran meanwhile', async () => {
		const request = spyOn(rotation, 'requestProxyRotation')
		const load = mock(async () => playable)
		load.mockImplementationOnce(async () => {
			await rotateProxy()

			return blocked
		})

		expect(await loadVideoDocument(VIDEO_ID, load)).toBe(playable)
		expect(load).toHaveBeenCalledTimes(2)
		expect(request).not.toHaveBeenCalled()
	})

	it('reports the refusal when there is no new address', async () => {
		spyOn(rotation, 'requestProxyRotation').mockResolvedValue(false)
		const load = mock(async () => blocked)

		expect(await loadVideoDocument(VIDEO_ID, load)).toMatchObject({
			playability: { status: 'login_required' },
		})
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('leaves the proxy alone for a private video', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)
		const refused = await documentWith('LOGIN_REQUIRED', 'This video is private')
		const load = mock(async () => refused)

		expect(await loadVideoDocument(VIDEO_ID, load)).toBe(refused)
		expect(request).not.toHaveBeenCalled()
	})
	it('does not hand out the cached document of the old address during a rotation', async () => {
		const { promise, resolve } = Promise.withResolvers<Response>()
		spyOn(globalThis, 'fetch').mockImplementation(stubFetch(async () => promise))
		const key = 'video:document:rotating001'
		await cached(key, 60_000, async () => ({ ...playable, title: 'old address' }))

		const flight = rotation.createProxyRotation({ url: 'http://proxy.test/rotate' })('bot check')
		const asked = getVideoDocument('rotating001')
		resolve(new Response('new address'))
		await flight
		// Stands in for the document YouTube would answer the new address with.
		await cached(key, 60_000, async () => ({ ...playable, title: 'new address' }))

		const document = await asked
		expect(document.title).toBe('new address')
	})
})

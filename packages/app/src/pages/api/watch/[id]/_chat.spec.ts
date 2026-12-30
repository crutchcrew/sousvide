import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Utils, type Innertube } from 'youtubei.js'

import { encodeCursor } from '#/server/cursor'
import { auxUrl } from '#/server/invidious/media-urls'
import { LIMITS } from '#/server/limits'
import { chatCursor } from '#/server/live-chat'
import { CircuitOpenError } from '#/server/upstream'
import * as youtubeClient from '#/server/youtube'
import replayResponse from '#tests/fixtures/live-chat/get-live-chat-replay.json'
import liveResponse from '#tests/fixtures/live-chat/get-live-chat.json'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './chat'

const videoId = 'chatRoute0A'

const live = encodeCursor(chatCursor(videoId), { token: 'liveToken%3D', isReplay: false })

const replay = encodeCursor(chatCursor(videoId), { token: 'replayToken%3D', isReplay: true })

const RAW_HOSTS = /googleusercontent\.com|\.ggpht\.com|gstatic\.com/u

/** The 48 px picture at `path`, as this server signs it. */
function signed(path: string): string {
	return auxUrl('https://video.example', `/ggpht/${path}=s48`)
}

describe('GET /api/watch/:id/chat', () => {
	const execute = mock()

	let address = 0

	async function call(query: Record<string, string>, clientAddress = `192.0.2.${(address += 1)}`) {
		const url = `https://video.example/api/watch/${videoId}/chat?${new URLSearchParams(query)}`
		const context = apiContextStub(new Request(url), { params: { id: videoId }, clientAddress })
		// oxlint-disable-next-line eslint/new-cap
		const response = await GET(context)

		return response
	}

	beforeEach(() => {
		execute.mockReset()

		// SAFETY: The fake implements the only call the route makes.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A stub of one call cannot implement the private client surface.
		const client = { actions: { execute } } as unknown as Innertube

		spyOn(youtubeClient, 'youtube').mockResolvedValue(client)
	})

	afterEach(() => {
		mock.restore()
	})

	it('answers a live page with signed images and a cursor for the same video', async () => {
		execute.mockResolvedValue({ data: liveResponse })

		const response = await call({ cursor: live })
		const text = await response.text()
		const body = JSON.parse(text)

		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(execute).toHaveBeenCalledWith('live_chat/get_live_chat', {
			continuation: 'liveToken%3D',
			parse: false,
		})
		expect(body).toMatchObject({
			items: [
				{
					author: {
						avatarUrl: signed('viewer-1'),
					},
					runs: [
						{ text: 'Hello ' },
						{ emojiUrl: signed('wave-emoji') },
						{ text: ' everyone ' },
						{ text: '😄' },
					],
				},
				{ amount: '$10.00' },
				{ kind: 'removal' },
				{ kind: 'removal' },
				{ kind: 'removal' },
				{ id: 'held-1' },
			],
			nextCursor: encodeCursor(chatCursor(videoId), {
				token: '0ofMyAObAhpeQ2lr%3D',
				isReplay: false,
			}),
			waitMs: 10_000,
		})
		expect(text).not.toMatch(RAW_HOSTS)
	})

	it('asks for a replay at the time of the viewer', async () => {
		execute.mockResolvedValue({ data: replayResponse })

		const response = await call({ cursor: replay, t: '75000' })

		expect(response.status).toBe(200)
		expect(execute).toHaveBeenCalledWith('live_chat/get_live_chat_replay', {
			continuation: 'replayToken%3D',
			currentPlayerState: { playerOffsetMs: '75000' },
			parse: false,
		})
	})

	it.each([
		['a missing one', {}],
		['a YouTube token', { cursor: 'liveToken%3D' }],
		[
			'one of another video',
			{
				cursor: encodeCursor(chatCursor('otherVideo0'), { token: 'liveToken%3D', isReplay: false }),
			},
		],
		[
			'one with a token YouTube never writes',
			{
				cursor: encodeCursor(chatCursor(videoId), { token: '../player?key="', isReplay: false }),
			},
		],
	])('answers 400 INVALID_CURSOR for %s, without asking YouTube', async (_, query) => {
		const response = await call(query)

		expect(response.status).toBe(400)
		expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
		expect(execute).not.toHaveBeenCalled()
	})

	it.each(['-1', '1.5', 'soon', '99999999999'])('answers 400 for the time %p', async (t) => {
		const response = await call({ cursor: replay, t })

		expect(response.status).toBe(400)
		expect(execute).not.toHaveBeenCalled()
	})

	it('has a rate limit of its own', async () => {
		execute.mockResolvedValue({ data: liveResponse })

		for (let index = 0; index < LIMITS.chat.capacity; index += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- The bucket empties one request at a time.
			await call({ cursor: live }, '198.51.100.7')
		}

		const limited = await call({ cursor: live }, '198.51.100.7')

		expect(limited.status).toBe(429)
		expect(limited.headers.get('Retry-After')).toBeString()
	})

	it.each([
		['an open circuit', new CircuitOpenError('innertube-chat')],
		['a 429', new Utils.InnertubeError('Request failed with status code 429')],
		['a 403', new Utils.InnertubeError('Request failed with status code 403')],
		['a 503', new Utils.InnertubeError('Request failed with status code 503')],
		['a timeout', new DOMException('The operation timed out', 'TimeoutError')],
	])('answers 503 RATE_LIMITED with Retry-After for %s', async (_, failure) => {
		execute.mockRejectedValue(failure)

		const response = await call({ cursor: live })

		expect(response.status).toBe(503)
		expect(response.headers.get('Retry-After')).toBe('60')
		expect(await response.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
	})

	it('answers 400 INVALID_CURSOR when YouTube refuses the token', async () => {
		execute.mockRejectedValue(new Utils.InnertubeError('Request failed with status code 400'))

		const response = await call({ cursor: live })

		expect(response.status).toBe(400)
		expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
	})
})

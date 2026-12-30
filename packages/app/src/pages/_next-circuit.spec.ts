import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { APIRoute } from 'astro'
import type { Innertube } from 'youtubei.js'

import { getComments } from '#/features/comments/server/comments'
import * as poTokenModule from '#/features/player/server/po-token'
import { searchPage } from '#/features/search/server/search'
import { circuitStates, guard } from '#/server/upstream'
import { fetchRelatedVideos } from '#/server/video'
import { fetchVideoDocument } from '#/server/video-document'
import { fetchWatchNext } from '#/server/watch-next'
import * as youtubeModule from '#/server/youtube'
import { documentPlayerFactory } from '#tests/factories/video-document'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './readyz'

const handleReadyz: APIRoute = GET

const timeout = new DOMException('The operation timed out.', 'TimeoutError')

const videoIds = ['nextvideo0A', 'nextvideo0E', 'nextvideo0I', 'nextvideo0M', 'nextvideo0Q']

/** A client whose videos and searches load; `/next` answers with `next`. */
function stubClient(next: () => Promise<{ data: object }>) {
	const execute = mock(async (path: string) =>
		path === '/next' ? next() : { data: documentPlayerFactory.build() },
	)

	const search = mock(async () => ({ results: [], page: {}, memo: { getType: () => [] } }))

	// SAFETY: the code under test only calls these four methods; the client's private fields prevent structural typing.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A stub cannot implement the unused private client surface.
	const client = {
		actions: { execute },
		search,
		getInfo: next,
		getComments: next,
	} as unknown as Innertube

	spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
}

async function loadDocument(videoId: string) {
	return fetchVideoDocument(videoId, undefined, {
		probe: async () => 'unknown',
		loadInfo: async () => null,
	})
}

async function readyzStatus(): Promise<number> {
	const response = await handleReadyz(apiContextStub(new Request('http://localhost/readyz')))

	return response.status
}

describe('the /next circuit', () => {
	afterEach(() => {
		mock.restore()

		for (const circuit of Object.values(globalThis.sousvideUpstreamCircuits ?? {})) {
			Object.assign(circuit, { state: 'closed', failures: 0, openedAt: 0 })
		}
	})

	it.each([
		['the video document', loadDocument],
		['the watch extras', fetchWatchNext],
		['related videos', fetchRelatedVideos],
		[
			'comments',
			async (videoId: string) => getComments(videoId, { continuation: null, sortBy: 'top' }),
		],
	])('keeps searches working when /next times out for %s', async (_, load) => {
		stubClient(async () => {
			throw timeout
		})

		await Promise.allSettled(videoIds.map(async (videoId) => load(videoId)))

		expect(circuitStates()).toMatchObject({
			'innertube-next': 'open',
			'innertube-browse': 'closed',
			'innertube-document': 'closed',
			'innertube-player': 'closed',
		})
		expect(await searchPage('cats')).toMatchObject({ videos: [] })
	})

	it('keeps /readyz healthy while only the /next circuit is open', async () => {
		spyOn(poTokenModule, 'minterStatus').mockReturnValue('ready')

		// The database and migrations pass too, so only a circuit can change the answer below.
		expect(await readyzStatus()).toBe(200)

		await Promise.allSettled(
			videoIds.map(async () =>
				guard('innertube-next', async () => {
					throw timeout
				}),
			),
		)

		expect(circuitStates()['innertube-next']).toBe('open')
		expect(await readyzStatus()).toBe(200)
	})

	it('still asks for /next while the browse circuit is open', async () => {
		stubClient(async () => ({ data: {} }))

		await Promise.allSettled(
			videoIds.map(async () =>
				guard('innertube-browse', async () => {
					throw timeout
				}),
			),
		)

		expect(circuitStates()['innertube-browse']).toBe('open')
		expect(await loadDocument('nextvideo0A')).toMatchObject({ nextMissing: false })
	})
})

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import trendingGaming from '#/features/search/server/fixtures/trending-gaming.json'
import * as aislistModule from '#/server/aislist'
import { assertContract } from '#/server/invidious/contracts/assert'
import { searchContract } from '#/server/invidious/contracts/search'
import { trendingContract } from '#/server/invidious/contracts/trending'
import type { User } from '#/server/user'
import * as youtubeModule from '#/server/youtube'
import { userFactory } from '#tests/factories/user'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { GET as trending } from './trending'

function context(query = '', user: User | null = null) {
	const request = new Request(`https://sousvide.test/api/v1/trending${query}`)

	return { request, url: new URL(request.url), locals: { user } }
}

function shelf(...ids: string[]) {
	return {
		itemSectionRenderer: {
			contents: ids.map((id) => youtubeSearchVideoFactory.transient({ id }).build()),
		},
	}
}

function rawTrendingPage(...ids: string[]) {
	return {
		contents: {
			twoColumnBrowseResultsRenderer: {
				tabs: [
					{
						tabRenderer: {
							content: {
								sectionListRenderer: {
									contents: [shelf(...ids), shelf(...ids.slice(0, 1))],
								},
							},
						},
					},
				],
			},
		},
	}
}

function trendingPage() {
	return Parser.parseResponse(rawTrendingPage('trend000001', 'trend000002'))
}

/* The slice of the shared client a regional request reads: the session's context and its HTTP client. */
function regionalClient(...ids: string[]) {
	const execute = mock().mockResolvedValue(trendingPage())
	const bodies: string[] = []

	const fetch = mock((_path: string, init: { body: Uint8Array }) => {
		bodies.push(new TextDecoder().decode(init.body))

		return Response.json(rawTrendingPage(...ids))
	})

	const session = {
		context: {
			client: { gl: 'US', hl: 'en', clientName: 'WEB' },
			user: { lockedSafetyMode: false },
		},
		http: { fetch },
	}

	// SAFETY: The fake implements only the calls the trending loaders make.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A browse-only client stub cannot implement the private client surface.
	const client = { actions: { execute }, session } as unknown as Innertube

	return { client, execute, fetch, bodies }
}

async function authorIds(user: User | null): Promise<string[]> {
	const response = await trending(context('?type=gaming', user), true, true)
	const body = await response.json()

	assertContract(searchContract, body)

	return body.map((item) => ('authorId' in item ? item.authorId : ''))
}

describe('trending', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves unique videos in page order, maps types to browse pages and caches 30 minutes', async () => {
		const response = trendingPage()

		const execute = mock().mockResolvedValue(response)
		// SAFETY: The fake implements only `actions.execute`, the one client call the loader makes.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A browse-only client stub cannot implement the private client surface.
		const client = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const first = await trending(context('?type=Gaming'), true, true)
		const second = await trending(context('?type=gaming'), true, true)
		const body = await first.json()
		await trending(context('?type=bogus'), true, true)
		await trending(context(), true, true)

		assertContract(searchContract, body)
		expect([first.status, second.status]).toEqual([200, 200])
		expect(body).toMatchObject([{ videoId: 'trend000001' }, { videoId: 'trend000002' }])
		expect(execute.mock.calls).toMatchObject([
			['/browse', { browseId: 'UCOpNcN46UbXVtpKMrmU4Abg' }],
			['/browse', { browseId: 'UC4R8DWoMoI7CAwX8_LjQHig' }],
		])
	})

	it('asks YouTube for the region a client names, and keeps one cache entry per region', async () => {
		const { client, execute, fetch, bodies } = regionalClient('trendDE0001', 'trendDE0002')
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const german = await trending(context('?type=gaming&region=de'), true, true)
		const body = await german.json()
		await trending(context('?type=gaming&region=DE'), true, true)
		await trending(context('?region=FR'), true, true)

		/* The session's context with only `gl` replaced, in the order the loader writes it. */
		const germanRequest = JSON.stringify({
			browseId: 'UCOpNcN46UbXVtpKMrmU4Abg',
			params: 'Egh0cmVuZGluZw%3D%3D',
			context: {
				client: { gl: 'DE', hl: 'en', clientName: 'WEB' },
				user: { lockedSafetyMode: false },
			},
		})

		assertContract(trendingContract, body)
		expect({
			videos: body.map((video) => video.videoId),
			paths: fetch.mock.calls.map(([path]) => path),
			german: bodies[0],
			french: [bodies[1]?.includes('UC4R8DWoMoI7CAwX8_LjQHig'), bodies[1]?.includes('"gl":"FR"')],
			homeRequests: execute.mock.calls.length,
		}).toEqual({
			videos: ['trendDE0001', 'trendDE0002'],
			paths: ['/browse', '/browse'],
			german: germanRequest,
			french: [true, true],
			homeRequests: 0,
		})
	})

	/*
	 * The Gaming channel's trending tab answers `gridVideoRenderer` items in a shelf's grid, recorded
	 * on 2026-11-14 and trimmed to three. Before the parser read them, every region answered `[]`.
	 * JP keeps its own cache entry, which no other case here fills.
	 */
	it('serves the grid videos of the recorded gaming page', async () => {
		const { client, fetch } = regionalClient()
		fetch.mockImplementation(() => Response.json(trendingGaming))
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const response = await trending(context('?type=gaming&region=JP'), true, true)
		const body = await response.json()

		assertContract(trendingContract, body)
		expect(body).toMatchObject([
			{
				type: 'video',
				videoId: 'fFlOTEiQ9x0',
				author: 'LoL Esports',
				authorId: 'UCvqRdlKsE5Q8mf8YXbdIJLw',
				authorVerified: true,
				viewCount: 6_586_856,
				viewCountText: '6,586,856 views',
				publishedText: 'Streamed 2h ago',
				lengthSeconds: 33_091,
				liveNow: false,
			},
			{ videoId: '3CSqGtwn8Uo', author: 'Iamskamal Blog', lengthSeconds: 16 },
			{ videoId: 'vs3p3mNhRXo', author: 'League of Legends', lengthSeconds: 122 },
		])
	})

	it.each(['', '?region=US', '?region=us', '?region=Germany', '?region=D1'])(
		'serves the home region through the shared client for "%s"',
		async (query) => {
			const { client, fetch } = regionalClient()
			spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

			const response = await trending(context(query), true, true)

			assertContract(trendingContract, await response.json())
			expect(fetch).not.toHaveBeenCalled()
		},
	)

	it('leaves AiSList channels out unless the signed-in user has opted out of hiding them', async () => {
		const execute = mock().mockResolvedValue(trendingPage())
		// SAFETY: The fake implements only `actions.execute`, the one client call the loader makes.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A browse-only client stub cannot implement the private client surface.
		const client = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const optedOut = userFactory.build({ preferences: { hideAiChannels: false } })

		const everything = await authorIds(optedOut)
		const [channelId] = everything

		spyOn(aislistModule, 'aislistChannelIds').mockReturnValue(new Set([channelId]))

		expect(await authorIds(null)).not.toContain(channelId)
		expect(await authorIds(optedOut)).toEqual(everything)
	})
})

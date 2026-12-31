/*
 * Preloaded into the server of the video link spec: YouTube answers every video but one with a
 * made-up one, every playlist with the same one, and a search with a video titled after the query.
 * It refuses the rest, so nothing leaves the machine.
 */
import { type } from 'arktype'

import { youtubeSearchVideoFactory } from '#tests/factories/youtube'
import { playlistResponse } from '#tests/factories/youtube-playlist-response'

import { GONE_VIDEO } from './search-video-link-ids'

const searchRequest = type({ query: 'string' })

function player(videoId: string) {
	if (videoId === GONE_VIDEO) {
		return { playabilityStatus: { status: 'ERROR', reason: 'Video unavailable' } }
	}

	const title = `Offline ${videoId}`
	const channelId = 'UCOfflineVideoLinkE2e000'

	return {
		playabilityStatus: { status: 'OK' },
		videoDetails: {
			videoId,
			title,
			author: 'Offline channel',
			channelId,
			lengthSeconds: '600',
			viewCount: '1000',
			shortDescription: '',
			allowRatings: true,
		},
		microformat: {
			playerMicroformatRenderer: {
				title: { simpleText: title },
				description: { simpleText: '' },
				thumbnail: { thumbnails: [] },
				embed: {},
				lengthSeconds: '600',
				ownerProfileUrl: 'http://www.youtube.com/@offline',
				externalChannelId: channelId,
				ownerChannelName: 'Offline channel',
				isFamilySafe: true,
				availableCountries: [],
				viewCount: '1000',
				category: 'Music',
				publishDate: '2026-03-05T20:00:00Z',
				uploadDate: '2026-03-05T20:00:00Z',
			},
		},
	}
}

function answer(url: URL, body: string): Response {
	if (url.pathname.endsWith('/youtubei/v1/browse')) {
		return Response.json(playlistResponse())
	}

	if (url.pathname.endsWith('/youtubei/v1/search')) {
		const { query } = searchRequest.assert(JSON.parse(body))
		const video = youtubeSearchVideoFactory.transient({ id: 'linkFoundVA', title: `[${query}]` })
		const contents = [{ itemSectionRenderer: { contents: [video.build()] } }]

		return Response.json({
			contents: {
				twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents } } },
			},
		})
	}

	if (url.pathname.endsWith('/youtubei/v1/player')) {
		return Response.json(player(/"videoId":"(?<id>[\w-]{11})"/u.exec(body)?.groups?.id ?? ''))
	}

	return url.pathname.startsWith('/youtubei/v1/')
		? Response.json({})
		: new Response('Offline', { status: 503 })
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return answer(new URL(request.url), await request.text())
	},
	{ preconnect: fetch.preconnect },
)

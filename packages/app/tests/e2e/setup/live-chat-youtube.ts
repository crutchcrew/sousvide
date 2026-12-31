/*
 * Preloaded into the server the chat spec starts for itself: YouTube knows a live stream, a past one
 * and a regular video, and no request leaves the machine. The spec answers the chat itself.
 */
import nextLive from '../../fixtures/live-chat/next-live.json'
import nextReplay from '../../fixtures/live-chat/next-replay.json'
import nextVideo from '../../fixtures/live-chat/next-video.json'
import { LIVE_VIDEO, MARKUP_VIDEO, PAST_VIDEO } from './live-chat'

function player(videoId: string) {
	const isLive = videoId === LIVE_VIDEO
	const title = `Offline ${videoId === MARKUP_VIDEO ? '</script><!--' : videoId}`

	return {
		playabilityStatus: { status: 'OK' },
		videoDetails: {
			videoId,
			title,
			author: 'Offline channel',
			channelId: 'UCOfflineLiveChatE2e0000',
			lengthSeconds: isLive ? '0' : '600',
			viewCount: '1000',
			shortDescription: '',
			allowRatings: true,
			isLive,
			isLiveContent: isLive || videoId === PAST_VIDEO,
		},
		microformat: {
			playerMicroformatRenderer: {
				title: { simpleText: title },
				description: { simpleText: '' },
				thumbnail: { thumbnails: [] },
				embed: {},
				lengthSeconds: isLive ? '0' : '600',
				ownerProfileUrl: 'http://www.youtube.com/@offline',
				externalChannelId: 'UCOfflineLiveChatE2e0000',
				ownerChannelName: 'Offline channel',
				isFamilySafe: true,
				availableCountries: [],
				viewCount: '1000',
				category: 'Entertainment',
				publishDate: '2026-01-01T00:00:00Z',
				uploadDate: '2026-01-01T00:00:00Z',
			},
		},
	}
}

function next(videoId: string) {
	if (videoId === LIVE_VIDEO) {
		return nextLive
	}

	return videoId === PAST_VIDEO ? nextReplay : nextVideo
}

function answer(url: URL, body: string): Response {
	if (!url.pathname.startsWith('/youtubei/v1/')) {
		return new Response('Offline', { status: 503 })
	}

	const videoId = /"videoId":"(?<id>[\w-]{11})"/u.exec(body)?.groups?.id ?? ''

	return Response.json(url.pathname.endsWith('/player') ? player(videoId) : next(videoId))
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return answer(new URL(request.url), await request.text())
	},
	{ preconnect: fetch.preconnect },
)

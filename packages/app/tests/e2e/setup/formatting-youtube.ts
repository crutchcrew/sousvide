/*
 * Preloaded into the server of the formatting spec: YouTube answers with one made-up channel and video, whose
 * counts take different Arabic plural forms, and refuses the rest, so nothing leaves the machine.
 */
import { FORMATTING_CHANNEL } from './formatting-ids'

const channel = {
	metadata: { channelMetadataRenderer: { title: 'Formatting', externalId: FORMATTING_CHANNEL } },
	header: {
		c4TabbedHeaderRenderer: {
			channelId: FORMATTING_CHANNEL,
			title: 'Formatting',
			subscriberCountText: { simpleText: '1.23M subscribers' },
			videosCountText: { runs: [{ text: '3 videos' }] },
		},
	},
	contents: {
		twoColumnBrowseResultsRenderer: {
			tabs: [
				{
					tabRenderer: {
						title: 'Videos',
						selected: true,
						endpoint: {
							commandMetadata: { webCommandMetadata: { url: '/@formatting/videos' } },
						},
					},
				},
			],
		},
	},
}

function player(videoId: string) {
	return {
		playabilityStatus: { status: 'OK' },
		videoDetails: {
			videoId,
			title: 'Formatted video',
			author: 'Formatting',
			channelId: FORMATTING_CHANNEL,
			lengthSeconds: '600',
			viewCount: '1234',
			shortDescription: '',
			allowRatings: true,
		},
		// Evening in UTC is the next day in Tokyo
		microformat: { playerMicroformatRenderer: { publishDate: '2026-03-05T20:00:00Z' } },
	}
}

function answer(pathname: string, body: string): Response {
	if (pathname.endsWith('/player')) {
		return Response.json(player(/"videoId":"(?<id>[\w-]{11})"/u.exec(body)?.groups?.id ?? ''))
	}

	if (pathname.endsWith('/browse')) {
		return Response.json(channel)
	}

	return pathname.startsWith('/youtubei/v1/')
		? Response.json({})
		: new Response('Offline', { status: 503 })
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return answer(new URL(request.url).pathname, await request.text())
	},
	{ preconnect: fetch.preconnect },
)

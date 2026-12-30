/*
 * Preloaded into a server a spec starts for itself: YouTube answers every video with a made-up one and
 * every search with the same result, and no request leaves the machine. The videos have no streams, so
 * nothing plays by itself.
 */
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

const searchResult = youtubeSearchVideoFactory.transient({
	id: 'privSrchVdA',
	title: 'Offline search result',
})

export function answer(url: URL, body: string): Response {
	if (!url.pathname.startsWith('/youtubei/v1/')) {
		return new Response('Offline', { status: 503 })
	}

	if (url.pathname.endsWith('/search')) {
		const contents = [{ itemSectionRenderer: { contents: [searchResult.build()] } }]

		return Response.json({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: { sectionListRenderer: { contents } },
				},
			},
		})
	}

	const videoId = /"videoId":"(?<id>[\w-]{11})"/u.exec(body)?.groups?.id ?? ''

	return Response.json(
		url.pathname.endsWith('/player')
			? {
					playabilityStatus: { status: 'OK' },
					videoDetails: {
						videoId,
						title: `Offline ${videoId}`,
						author: 'Offline channel',
						channelId: 'UCOfflineYouTubeE2eTest0',
						lengthSeconds: '600',
						viewCount: '1000',
						shortDescription: '',
						allowRatings: true,
					},
				}
			: {},
	)
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return answer(new URL(request.url), await request.text())
	},
	{ preconnect: fetch.preconnect },
)

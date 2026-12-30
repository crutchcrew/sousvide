import { cardVideos } from './dearrow-card-videos'

/*
 * Loaded before the server of the DeArrow cards spec: answers InnerTube's `search` with one video and
 * DeArrow's lookups with the voted titles, and refuses every other request, so nothing leaves the
 * machine.
 */

const { found } = cardVideos

const searchResponse = {
	contents: {
		twoColumnSearchResultsRenderer: {
			primaryContents: {
				sectionListRenderer: {
					contents: [
						{
							itemSectionRenderer: {
								contents: [
									{
										videoRenderer: {
											videoId: found.id,
											title: { runs: [{ text: found.original }] },
											lengthText: { simpleText: '10:00' },
											shortViewCountText: { simpleText: '1K views' },
											ownerText: { runs: [{ text: 'Search channel' }] },
										},
									},
								],
							},
						},
					],
				},
			},
		},
	},
}

const branding = Object.fromEntries(
	Object.values(cardVideos).map(({ id, voted }) => [
		id,
		{ titles: [{ title: voted, original: false, votes: 1, locked: false }], thumbnails: [] },
	]),
)

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const { pathname } = new URL(new Request(input, init).url)

	if (pathname.endsWith('/youtubei/v1/search')) {
		return Response.json(searchResponse)
	}

	return pathname.startsWith('/api/branding/')
		? Response.json(branding)
		: new Response(null, { status: 503 })
}

globalThis.fetch = Object.assign(answer, { preconnect: fetch.preconnect })

import { playlistVideoRawFactory } from '#tests/factories/playlist-video'

/*
 * Loaded before the server of the YouTube playlist spec: answers InnerTube's `browse` with a made-up
 * playlist of 250 videos, 100 at a time, and refuses every other request, so nothing leaves the machine.
 */

const TOTAL = 250

const CHUNK = 100

/** The items from `start`, and the item that carries the token of the next ones. */
function itemsFrom(start: number) {
	const end = Math.min(start + CHUNK, TOTAL)

	const videos = Array.from({ length: end - start }, (_, offset) => {
		const position = start + offset + 1

		return playlistVideoRawFactory
			.transient({
				videoId: `tube${`${position}`.padStart(6, '0')}A`,
				title: `Tube ${position}`,
				position,
				// A page is allowed to hold fewer than 100 rows.
				isPlayable: position !== 150,
			})
			.build()
	})

	const next = {
		continuationItemRenderer: {
			trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
			continuationEndpoint: {
				commandMetadata: { webCommandMetadata: { apiUrl: '/youtubei/v1/browse' } },
				continuationCommand: { token: `${end}`, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
			},
		},
	}

	return end < TOTAL ? [...videos, next] : videos
}

function firstPage() {
	return {
		metadata: { playlistMetadataRenderer: { title: 'Long tube' } },
		sidebar: {
			playlistSidebarRenderer: {
				items: [
					{
						playlistSidebarPrimaryInfoRenderer: {
							title: { simpleText: 'Long tube' },
							stats: [{ simpleText: `${TOTAL} videos` }],
						},
					},
				],
			},
		},
		contents: {
			twoColumnBrowseResultsRenderer: {
				tabs: [
					{
						tabRenderer: {
							selected: true,
							content: {
								sectionListRenderer: {
									contents: [
										{
											itemSectionRenderer: {
												contents: [{ playlistVideoListRenderer: { contents: itemsFrom(0) } }],
											},
										},
									],
								},
							},
						},
					},
				],
			},
		},
	}
}

function nextPage(token: string) {
	return {
		onResponseReceivedActions: [
			{ appendContinuationItemsAction: { continuationItems: itemsFrom(Number(token)) } },
		],
	}
}

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const request = new Request(input, init)

	if (!new URL(request.url).pathname.endsWith('/youtubei/v1/browse')) {
		return new Response(null, { status: 503 })
	}

	// SAFETY: youtubei.js sends every `browse` as JSON, a continuation with its token.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	const { continuation } = (await request.json()) as { continuation?: string }

	return Response.json(continuation === undefined ? firstPage() : nextPage(continuation))
}

globalThis.fetch = Object.assign(answer, { preconnect: fetch.preconnect })

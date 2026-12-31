/*
 * Preloaded into the server of the search filters spec: YouTube answers a search with three pages of
 * made-up videos titled after the filters it was asked for, and refuses the rest, so nothing leaves
 * the machine. The next page's token carries the filters, as YouTube's does.
 */
import { type } from 'arktype'

import { youtubeLockupFactory, youtubeSearchVideoFactory } from '#tests/factories/youtube'

const PAGES = 3

const PAGE = 20

const searchRequest = type({ 'query?': 'string', 'params?': 'string', 'continuation?': 'string' })

/** The fields of a search's `params` as "tag=value": the order first, the filters after a bar. */
function readParams(params: string): string {
	// Every tag and value these filters use fits in one byte.
	const bytes = [...Uint8Array.fromBase64(decodeURIComponent(params))]
	const order: string[] = []
	const filters: string[] = []

	while (bytes.length > 0) {
		const [key = 0, value = 0] = bytes.splice(0, 2)

		if (key === 18) {
			const inner = bytes.splice(0, value)

			while (inner.length > 0) {
				const [tag = 0, set = 0] = inner.splice(0, 2)

				filters.push(`${tag / 8}=${set}`)
			}
		} else {
			order.push(`${key / 8}=${value}`)
		}
	}

	return `${order.join(' ')}|${filters.join(' ')}`
}

function answer(body: string): Response {
	const { query = '', params = '', continuation } = searchRequest.assert(JSON.parse(body))

	const [asked = '', page = '1'] = continuation?.split('#') ?? [`${query} ${readParams(params)}`]

	// Type 9 is Shorts.
	const shorts = asked.includes('2=9')

	const videos = Array.from({ length: PAGE }, (_, index) => {
		const video = {
			id: `filters${page}${`${index}`.padStart(2, '0')}A`,
			title: `[${asked}] ${page}.${index + 1}`,
		}

		return shorts
			? youtubeLockupFactory.transient({ ...video, contentType: 'SHORT' }).build()
			: youtubeSearchVideoFactory.transient(video).build()
	})

	const contents = [
		{
			itemSectionRenderer: {
				contents: shorts ? [{ gridShelfViewModel: { contents: videos } }] : videos,
			},
		},
		...(Number(page) < PAGES
			? [
					{
						continuationItemRenderer: {
							trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
							continuationEndpoint: {
								continuationCommand: {
									token: `${asked}#${Number(page) + 1}`,
									request: 'CONTINUATION_REQUEST_TYPE_SEARCH',
								},
							},
						},
					},
				]
			: []),
	]

	return Response.json(
		continuation === undefined
			? {
					contents: {
						twoColumnSearchResultsRenderer: {
							primaryContents: { sectionListRenderer: { contents } },
						},
					},
				}
			: {
					onResponseReceivedCommands: [
						{ appendContinuationItemsAction: { continuationItems: contents } },
					],
				},
	)
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return new URL(request.url).pathname.endsWith('/youtubei/v1/search')
			? answer(await request.text())
			: new Response('Offline', { status: 503 })
	},
	{ preconnect: fetch.preconnect },
)

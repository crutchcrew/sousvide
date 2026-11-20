import { afterEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import { hashtagContract } from '#/server/invidious/contracts/hashtag'
import * as youtubeModule from '#/server/youtube'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { GET as hashtag } from './hashtag/[tag]'

function context(tag: string, query = '') {
	const request = new Request(`https://sousvide.test/api/v1/hashtag/${tag}${query}`)

	return { request, url: new URL(request.url), params: { tag }, locals: { user: null } }
}

/* The cursor and hashtag sit in a second base64 layer inside the outer message. */
function decodeToken(token: string): string {
	const outer = atob(token.replaceAll('-', '+').replaceAll('_', '/'))
	const inner = /[\w-]+=*/u.exec(outer.slice(outer.indexOf('\u001A') + 2))?.[0] ?? ''

	return outer + atob(inner.replaceAll('-', '+').replaceAll('_', '/'))
}

function page() {
	const ids = Array.from({ length: 60 }, (_, index) => `tag${String(index).padStart(8, '0')}`)

	return Parser.parseResponse({
		onResponseReceivedActions: [
			{
				appendContinuationItemsAction: {
					continuationItems: ids.map((id) => ({
						richItemRenderer: {
							content: youtubeSearchVideoFactory
								.transient({
									id,
									title: `Title ${id}`,
									channelName: 'Martin Garrix',
									published: '3 years ago',
									duration: '56:41',
									views: '40,504,893 views',
								})
								.build(),
						},
					})),
				},
			},
		],
	})
}

describe('hashtag', () => {
	afterEach(() => {
		mock.restore()
		setSystemTime()
	})

	it('serves 60 videos per page and pages by cursor offset', async () => {
		setSystemTime(new Date('2026-06-10T12:00:00Z'))

		const execute =
			mock<
				(path: string, args: { continuation: string }) => Promise<ReturnType<typeof page>>
			>().mockResolvedValue(page())

		// SAFETY: The fake implements only `actions.execute`, the one client call the loader makes.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A browse-only client stub cannot implement the private client surface.
		const client = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const first = await hashtag(context('martingarrix'), true, true)
		const body = hashtagContract.assert(await first.json())
		await hashtag(context('martingarrix', '?page=2'), true, true)
		await hashtag(context('martingarrix', '?page=oops'), true, true)

		const tokens = execute.mock.calls.map(([, args]) => decodeToken(args.continuation))

		expect(body.results).toHaveLength(60)
		expect(body.results[11]).toMatchObject({
			type: 'video',
			videoId: 'tag00000011',
			title: 'Title tag00000011',
			author: 'Martin Garrix',
			published: Date.UTC(2023, 5, 10, 12) / 1000,
			lengthSeconds: 3401,
			viewCount: 40_504_893,
			liveNow: false,
			premium: false,
		})
		expect(execute).toHaveBeenCalledTimes(2)
		expect(tokens[0]).toContain('FEhashtag')
		expect(tokens[0]).toContain('martingarrix')
		expect(tokens[0]).not.toBe(tokens[1])
	})

	it('answers upstream failures with 400 and the message', async () => {
		spyOn(youtubeModule, 'youtube').mockRejectedValue(new Error('hashtag broke'))
		const response = await hashtag(context('broken'), true, true)

		expect({ status: response.status, body: await response.json() }).toEqual({
			status: 400,
			body: { error: 'hashtag broke' },
		})
	})
})

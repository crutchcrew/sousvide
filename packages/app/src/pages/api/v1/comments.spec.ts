import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { eq } from 'drizzle-orm'

import * as commentsModule from '#/features/comments/server/comments'
import { commentsJson } from '#/features/comments/server/comments.invidious'
import { db } from '#/server/db'
import { videosTable } from '#/server/db/schema/youtube'
import { commentDataFactory } from '#tests/factories/comment'

import { GET as comments } from './comments/[id]'

interface CommentsBody {
	continuation?: string
	comments: { replies?: { continuation: string } }[]
}

async function body(response: Response): Promise<CommentsBody> {
	const parsed: unknown = await response.json()

	// SAFETY: the route under test answers the comments contract.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Typing a parsed test response.
	return parsed as CommentsBody
}

function context(id: string, query = '') {
	const request = new Request(`https://sousvide.test/api/v1/comments/${id}${query}`)

	/* An anonymous request is limited by its address, which the route reads from the context. */
	return {
		request,
		url: new URL(request.url),
		clientAddress: '203.0.113.22',
		params: { id },
		locals: { user: null },
	}
}

describe('comments', () => {
	afterAll(() => {
		db.delete(videosTable).where(eq(videosTable.id, 'cmtInvid001')).run()
	})

	beforeEach(() => {
		/* The comments, lists and items of this spec's video go with its row. */
		db.delete(videosTable).where(eq(videosTable.id, 'cmtInvid001')).run()
	})

	afterEach(() => {
		mock.restore()
	})

	it('loads the requested sort and continuation, and refuses other sources and formats', async () => {
		const load = spyOn(commentsModule, 'getComments').mockResolvedValue({
			videoId: 'cmtInvid001',
			commentCount: null,
			comments: [],
			continuation: null,
		})

		const [ok, reddit, html, bad, closed] = await Promise.all([
			comments(context('cmtInvid001', '?sort_by=NEW&continuation=tok'), true, true),
			comments(context('cmtInvid001', '?source=reddit'), true, true),
			comments(context('cmtInvid001', '?format=html'), true, true),
			comments(context('nope'), true, true),
			comments(context('cmtInvid001'), true, false),
		])

		expect({
			statuses: [ok.status, reddit.status, html.status, bad.status, closed.status],
			body: await ok.json(),
			calls: load.mock.calls,
		}).toEqual({
			statuses: [200, 404, 400, 404, 403],
			body: { comments: [] },
			calls: [['cmtInvid001', { continuation: 'tok', sortBy: 'new' }]],
		})
	})

	it('serves the stored page in the upstream shape, with a cursor for the next page', async () => {
		const thread = commentDataFactory.build({ replies: { count: '3', continuation: 'yt-replies' } })
		const page = commentDataFactory.buildList(19, { replies: null })

		const document = {
			videoId: 'cmtInvid001',
			commentCount: 99,
			comments: [thread, ...page],
			continuation: 'yt-next',
		}

		const load = spyOn(commentsModule, 'getComments').mockResolvedValue(document)

		const firstResponse = await comments(context('cmtInvid001'), true, true)
		const againResponse = await comments(context('cmtInvid001'), true, true)
		const first = await body(firstResponse)
		const again = await body(againResponse)

		const cursor = first.comments[0]?.replies?.continuation ?? ''

		const expected = commentsJson(
			{
				...document,
				continuation: first.continuation ?? null,
				comments: [{ ...thread, replies: { count: '3', continuation: cursor } }, ...page],
			},
			'https://sousvide.test',
		)

		expect(first).toEqual(expected)
		expect(again).toEqual(first)
		expect(first.continuation).toStartWith('sv1.')
		expect(first.comments[0]?.replies?.continuation).toStartWith('sv1.')
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('answers 400 for a malformed cursor', async () => {
		const response = await comments(context('cmtInvid001', '?continuation=sv1.%21'), true, true)

		expect(response.status).toBe(400)
	})
})

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as postComments from '#/features/comments/server/post-comments'
import * as community from '#/features/search/server/community'
import { assertContract } from '#/server/invidious/contracts/assert'
import { postCommentsContract } from '#/server/invidious/contracts/post-comments'
import type { User } from '#/server/user'
import { commentDataFactory } from '#tests/factories/comment'
import { userFactory } from '#tests/factories/user'

import { GET as comments } from './post/[id]/comments'

const UCID = 'UCchef000000000000000000'

const POST_ID = 'UgkxPostId'

/* No community post is recorded in the repository, so the pages here are factory data. */
function context(query = '', user: User | null = userFactory.build()) {
	const request = new Request(`https://sousvide.test/api/v1/post/${POST_ID}/comments${query}`)

	return { request, url: new URL(request.url), params: { id: POST_ID }, locals: { user } }
}

function page(continuation: string | null = null) {
	const thread = commentDataFactory.build({ replies: { count: '3', continuation: 'yt-replies' } })

	return {
		videoId: POST_ID,
		commentCount: 12,
		comments: [thread, ...commentDataFactory.buildList(2)],
		continuation,
	}
}

describe('GET /api/v1/post/:id/comments', () => {
	afterEach(() => {
		mock.restore()
	})

	it('answers the upstream shape, with postId where a video has videoId', async () => {
		const document = page('yt-next')
		const load = spyOn(postComments, 'getPostComments').mockResolvedValue(document)

		const response = await comments(context(`?ucid=${UCID}&sort_by=NEW`), true, true)
		const body: unknown = await response.json()

		assertContract(postCommentsContract, body)
		expect({ status: response.status, body, calls: load.mock.calls }).toMatchObject({
			status: 200,
			body: {
				postId: POST_ID,
				commentCount: 12,
				continuation: 'yt-next',
				comments: [{ replies: { replyCount: 3, continuation: 'yt-replies' } }, {}, {}],
			},
			calls: [[POST_ID, { channelId: UCID, continuation: null, sortBy: 'new' }]],
		})
		expect(body).not.toHaveProperty('videoId')
	})

	it('answers a post without comments as an empty list', async () => {
		spyOn(postComments, 'getPostComments').mockResolvedValue({
			videoId: POST_ID,
			commentCount: null,
			comments: [],
			continuation: null,
		})

		const response = await comments(context(`?ucid=${UCID}`), true, true)
		const body: unknown = await response.json()

		assertContract(postCommentsContract, body)
		expect(body).toEqual({ comments: [] })
	})

	it('resolves the channel from the post when ucid is missing, and refuses a post it cannot place', async () => {
		const load = spyOn(postComments, 'getPostComments').mockResolvedValue(page())
		const resolve = spyOn(community, 'resolvePostChannel')
		resolve
			.mockResolvedValueOnce(UCID)
			.mockRejectedValueOnce(new Error('Requested entity was not found.'))

		const resolved = await comments(context(), true, true)
		const unknown = await comments(context(), true, true)

		expect({
			statuses: [resolved.status, unknown.status],
			error: await unknown.json(),
			resolved: resolve.mock.calls,
			loaded: load.mock.calls.map(([, options]) => options.channelId),
		}).toEqual({
			statuses: [200, 400],
			error: { error: 'Invalid post ID' },
			resolved: [[POST_ID], [POST_ID]],
			loaded: [UCID],
		})
	})

	it('replays a continuation without looking the channel up', async () => {
		const load = spyOn(postComments, 'getPostComments').mockResolvedValue(page())
		const resolve = spyOn(community, 'resolvePostChannel')

		const response = await comments(context('?continuation=yt-replies'), true, true)

		expect({
			status: response.status,
			resolved: resolve.mock.calls.length,
			calls: load.mock.calls,
		}).toEqual({
			status: 200,
			resolved: 0,
			calls: [[POST_ID, { channelId: '', continuation: 'yt-replies', sortBy: 'top' }]],
		})
	})

	it('refuses the HTML format and an anonymous caller on a private instance', async () => {
		const load = spyOn(postComments, 'getPostComments')

		const [html, closed] = await Promise.all([
			comments(context(`?ucid=${UCID}&format=html`), true, true),
			comments(context(`?ucid=${UCID}`, null), true, false),
		])

		expect([html.status, closed.status, load.mock.calls.length]).toEqual([400, 403, 0])
	})
})

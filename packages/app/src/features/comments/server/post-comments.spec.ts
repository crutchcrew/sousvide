import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { YTNodes, type Innertube } from 'youtubei.js'

import * as youtubeModule from '#/server/youtube'

import { COMMENTS_OFF_MESSAGE } from './comments'
import { getPostComments } from './post-comments'

const UCID = 'UCchef000000000000000000'

const POST_ID = 'UgkxPostId'

/* A comments page as youtubei.js parses it: one comment and the token of the next page. */
function commentsPage(commentId: string, next: string) {
	const comment = new YTNodes.CommentView({ commentId })

	const more = new YTNodes.ContinuationItem({
		continuationEndpoint: {
			continuationCommand: { token: next, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
		},
	})

	const action = Object.assign(new YTNodes.AppendContinuationItemsAction({}), {
		contents: [comment, more],
	})

	return { on_response_received_endpoints: [action] }
}

function client() {
	const stub = {
		getPostComments: mock().mockResolvedValue({ page: commentsPage('first', 'yt-page-2') }),
		actions: { execute: mock().mockResolvedValue(commentsPage('second', 'yt-page-3')) },
	}

	// SAFETY: The fake implements only the two calls the loader makes.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A comments-only client stub cannot implement the private client surface.
	spyOn(youtubeModule, 'youtube').mockResolvedValue(stub as unknown as Innertube)

	return stub
}

describe('getPostComments', () => {
	afterEach(() => {
		mock.restore()
	})

	it('asks YouTube for the first page of the post in the requested order', async () => {
		const stub = client()

		const document = await getPostComments(POST_ID, {
			channelId: UCID,
			continuation: null,
			sortBy: 'new',
		})

		expect({ document, calls: stub.getPostComments.mock.calls }).toMatchObject({
			document: {
				videoId: POST_ID,
				comments: [{ commentId: 'first', replies: null }],
				continuation: 'yt-page-2',
			},
			calls: [[POST_ID, UCID, 'NEWEST_FIRST']],
		})
	})

	it('replays a continuation as a browse request', async () => {
		const stub = client()

		const document = await getPostComments(POST_ID, {
			channelId: '',
			continuation: 'yt-page-2',
			sortBy: 'top',
		})

		expect({
			comments: document.comments.map((comment) => comment.commentId),
			continuation: document.continuation,
			browse: stub.actions.execute.mock.calls,
			first: stub.getPostComments.mock.calls.length,
		}).toEqual({
			comments: ['second'],
			continuation: 'yt-page-3',
			browse: [['/browse', { continuation: 'yt-page-2', parse: true }]],
			first: 0,
		})
	})

	it('answers an empty page for a post with comments turned off', async () => {
		const stub = client()
		stub.getPostComments.mockRejectedValue(new Error(COMMENTS_OFF_MESSAGE))

		const document = await getPostComments(POST_ID, {
			channelId: UCID,
			continuation: null,
			sortBy: 'top',
		})

		expect(document).toEqual({
			videoId: POST_ID,
			commentCount: null,
			comments: [],
			continuation: null,
		})
	})
})

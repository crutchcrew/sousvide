import { beforeEach, describe, expect, it } from 'bun:test'

import { nativeCommentFactory, nativeCommentsFactory } from '#tests/factories/native-comment'
import { deferredPages } from '#tests/setup/deferred-pages'

import type { CommentsResult } from './comments-api'
import { CommentsState } from './comments.state'

const first = nativeCommentFactory.build({ id: 'UgxFirst', repliesCursor: 'replies-first' })

const second = nativeCommentFactory.build({ id: 'UgxSecond' })

const reply = nativeCommentFactory.build({ id: 'UgxReply' })

const otherReply = nativeCommentFactory.build({ id: 'UgxOtherReply' })

function ok(overrides: Parameters<typeof nativeCommentsFactory.build>[0]): CommentsResult {
	return { kind: 'ok', page: nativeCommentsFactory.build(overrides) }
}

describe('CommentsState replies', () => {
	let pages: ReturnType<typeof deferredPages>

	let state: CommentsState

	beforeEach(async () => {
		pages = deferredPages()
		state = new CommentsState({ videoId: 'dQw4w9WgXcQ', fetchPage: pages.fetchPage })

		const loading = state.load()
		pages.settle(0, ok({ comments: [first, second], nextCursor: 'next' }))
		await loading
	})

	it('loads replies with the comment’s own continuation on the first open', async () => {
		const opening = state.toggleReplies(first.id)

		expect(state.threads[first.id]).toMatchObject({ open: true, status: 'loading', replies: [] })
		expect(pages.requests.at(-1)).toEqual({ sort: 'top', continuation: 'replies-first' })

		pages.settle(1, ok({ comments: [reply], nextCursor: 'more-replies' }))
		await opening

		expect(state.threads[first.id]).toEqual({
			open: true,
			status: 'ready',
			replies: [reply],
			continuation: 'more-replies',
			retryAfter: null,
		})
	})

	it('keeps loaded replies when the thread is closed and reopened', async () => {
		const opening = state.toggleReplies(first.id)
		pages.settle(1, ok({ comments: [reply] }))
		await opening

		await state.toggleReplies(first.id)

		expect(state.threads[first.id]).toMatchObject({ open: false, replies: [reply] })

		await state.toggleReplies(first.id)

		expect(state.threads[first.id]).toMatchObject({ open: true, replies: [reply] })
		expect(pages.requests).toHaveLength(2)
	})

	it('does nothing for a comment without replies', async () => {
		await state.toggleReplies(second.id)

		expect(state.threads).toEqual({})
		expect(pages.requests).toHaveLength(1)
	})

	it('appends more replies without repeating one', async () => {
		const opening = state.toggleReplies(first.id)
		pages.settle(1, ok({ comments: [reply], nextCursor: 'more-replies' }))
		await opening

		const more = state.loadMoreReplies(first.id)

		expect(state.threads[first.id]).toMatchObject({ status: 'loading', replies: [reply] })

		pages.settle(2, ok({ comments: [reply, otherReply], nextCursor: null }))
		await more

		expect(pages.requests.at(-1)).toEqual({ sort: 'top', continuation: 'more-replies' })
		expect(state.threads[first.id]).toMatchObject({
			status: 'ready',
			replies: [reply, otherReply],
			continuation: null,
		})
	})

	it('does not fetch more replies twice at once', async () => {
		const opening = state.toggleReplies(first.id)
		pages.settle(1, ok({ comments: [reply], nextCursor: 'more-replies' }))
		await opening

		const more = state.loadMoreReplies(first.id)
		await state.loadMoreReplies(first.id)

		pages.settle(2, ok({ comments: [otherReply] }))
		await more

		expect(pages.requests).toHaveLength(3)
	})

	it('retries a failed first load from the comment’s continuation', async () => {
		const opening = state.toggleReplies(first.id)
		pages.settle(1, { kind: 'busy', retryAfter: 12 })
		await opening

		expect(state.threads[first.id]).toMatchObject({ status: 'busy', retryAfter: 12 })

		const retrying = state.retryReplies(first.id)
		pages.settle(2, ok({ comments: [reply] }))
		await retrying

		expect(pages.requests.at(-1)).toEqual({ sort: 'top', continuation: 'replies-first' })
		expect(state.threads[first.id]).toMatchObject({
			status: 'ready',
			replies: [reply],
			retryAfter: null,
		})
	})

	it('keeps the replies when a later replies page fails', async () => {
		const opening = state.toggleReplies(first.id)
		pages.settle(1, ok({ comments: [reply], nextCursor: 'more-replies' }))
		await opening

		const more = state.loadMoreReplies(first.id)
		pages.settle(2, { kind: 'failed' })
		await more

		expect(state.threads[first.id]).toMatchObject({ status: 'error', replies: [reply] })

		const retrying = state.retryReplies(first.id)
		pages.settle(3, ok({ comments: [otherReply] }))
		await retrying

		expect(pages.requests.at(-1)).toEqual({ sort: 'top', continuation: 'more-replies' })
		expect(state.threads[first.id]).toMatchObject({ replies: [reply, otherReply] })
	})
})

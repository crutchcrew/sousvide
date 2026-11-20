import { beforeEach, describe, expect, it } from 'bun:test'

import { nativeCommentFactory, nativeCommentsFactory } from '#tests/factories/native-comment'
import { deferredPages } from '#tests/setup/deferred-pages'

import type { NativeCommentsSummary } from '../shared/comments'
import type { CommentsResult } from './comments-api'
import { CommentsState } from './comments.state'

const first = nativeCommentFactory.build({ id: 'UgxFirst', repliesCursor: 'replies-first' })

const second = nativeCommentFactory.build({ id: 'UgxSecond' })

function ok(overrides: Parameters<typeof nativeCommentsFactory.build>[0]): CommentsResult {
	return { kind: 'ok', page: nativeCommentsFactory.build(overrides) }
}

function summaryOf(overrides: Partial<NativeCommentsSummary>): NativeCommentsSummary {
	return { count: 5, disabled: false, preview: null, ...overrides }
}

describe('CommentsState teaser and cancelling', () => {
	let pages: ReturnType<typeof deferredPages>

	let state: CommentsState

	beforeEach(() => {
		pages = deferredPages()
		state = new CommentsState({ videoId: 'dQw4w9WgXcQ', fetchPage: pages.fetchPage })
	})

	describe('with a teaser', () => {
		it('starts disabled without a request when the teaser says comments are off', async () => {
			state = new CommentsState({
				videoId: 'v',
				summary: summaryOf({ disabled: true, count: null }),
				fetchPage: pages.fetchPage,
			})

			await state.load()

			expect(state.status).toBe('disabled')
			expect(pages.requests).toEqual([])
		})

		it('starts empty without a request when the teaser count is 0', async () => {
			state = new CommentsState({
				videoId: 'v',
				summary: summaryOf({ count: 0 }),
				fetchPage: pages.fetchPage,
			})

			await state.load()

			expect(state).toMatchObject({ status: 'empty', commentCount: 0 })
			expect(pages.requests).toEqual([])
		})

		it('shows the teaser count until the first page arrives, then the page wins', async () => {
			state = new CommentsState({
				videoId: 'v',
				summary: summaryOf({ count: 5 }),
				fetchPage: pages.fetchPage,
			})

			const loading = state.load()

			expect(state.commentCount).toBe(5)

			pages.settle(0, ok({ commentCount: 6, comments: [first] }))
			await loading

			expect(state).toMatchObject({ status: 'ready', commentCount: 6 })
		})

		it('loads normally when the teaser is not there yet', async () => {
			state = new CommentsState({ videoId: 'v', summary: null, fetchPage: pages.fetchPage })

			const loading = state.load()
			pages.settle(0, ok({ comments: [first] }))
			await loading

			expect(state.status).toBe('ready')
		})
	})

	describe('cancelling', () => {
		it('aborts the first page on a sort switch', async () => {
			const loading = state.load()

			const switching = state.setSort('new')

			expect(pages.signals[0]?.aborted).toBe(true)
			expect(pages.signals[1]?.aborted).toBe(false)

			pages.settle(0, { kind: 'aborted' })
			pages.settle(1, ok({ comments: [second] }))
			await Promise.all([loading, switching])

			expect(state).toMatchObject({ status: 'ready', comments: [second] })
		})

		it('ignores an aborted answer without showing an error', async () => {
			const loading = state.load()
			const switching = state.setSort('new')

			pages.settle(1, ok({ comments: [second] }))
			pages.settle(0, { kind: 'aborted' })
			await Promise.all([loading, switching])

			expect(state).toMatchObject({ status: 'ready', more: 'idle' })
		})

		it('aborts a next page and replies on a sort switch', async () => {
			const loading = state.load()
			pages.settle(0, ok({ comments: [first], nextCursor: 'next' }))
			await loading

			const more = state.loadMore()
			const opening = state.toggleReplies(first.id)
			const switching = state.setSort('new')

			expect(pages.signals.slice(1, 3).map((signal) => signal?.aborted)).toEqual([true, true])

			pages.settle(1, { kind: 'aborted' })
			pages.settle(2, { kind: 'aborted' })
			pages.settle(3, ok({ comments: [second] }))
			await Promise.all([more, opening, switching])

			expect(state).toMatchObject({ more: 'idle', comments: [second], threads: {} })
		})

		it('aborts and drops everything in flight when disposed', async () => {
			const loading = state.load()

			state.dispose()
			pages.settle(0, ok({ comments: [first] }))
			await loading

			expect(pages.signals[0]?.aborted).toBe(true)
			expect(state.comments).toEqual([])
		})
	})
})

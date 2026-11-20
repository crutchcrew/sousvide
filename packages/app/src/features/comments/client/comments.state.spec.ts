import { beforeEach, describe, expect, it } from 'bun:test'

import { nativeCommentFactory, nativeCommentsFactory } from '#tests/factories/native-comment'
import { deferredPages } from '#tests/setup/deferred-pages'

import type { CommentsResult } from './comments-api'
import { CommentsState } from './comments.state'

const first = nativeCommentFactory.build({ id: 'UgxFirst', repliesCursor: 'replies-first' })

const second = nativeCommentFactory.build({ id: 'UgxSecond' })

const third = nativeCommentFactory.build({ id: 'UgxThird' })

const reply = nativeCommentFactory.build({ id: 'UgxReply' })

function ok(overrides: Parameters<typeof nativeCommentsFactory.build>[0]): CommentsResult {
	return { kind: 'ok', page: nativeCommentsFactory.build(overrides) }
}

describe('CommentsState', () => {
	let pages: ReturnType<typeof deferredPages>

	let state: CommentsState

	beforeEach(() => {
		pages = deferredPages()
		state = new CommentsState({ videoId: 'dQw4w9WgXcQ', fetchPage: pages.fetchPage })
	})

	describe('load', () => {
		it('shows loading, then the first page', async () => {
			const loading = state.load()

			expect(state.status).toBe('loading')
			expect(pages.requests).toEqual([{ sort: 'top', continuation: null }])

			pages.settle(0, ok({ commentCount: 42, comments: [first, second], nextCursor: 'next' }))
			await loading

			expect(state).toMatchObject({
				status: 'ready',
				commentCount: 42,
				comments: [first, second],
				continuation: 'next',
			})
		})

		it('does not fetch twice', async () => {
			const loading = state.load()
			await state.load()

			pages.settle(0, ok({ comments: [first] }))
			await loading
			await state.load()

			expect(pages.requests).toHaveLength(1)
		})

		it('is empty for a page without comments', async () => {
			const loading = state.load()
			pages.settle(0, ok({ commentCount: 0 }))
			await loading

			expect(state.status).toBe('empty')
		})

		it('is disabled when comments are turned off', async () => {
			const loading = state.load()
			pages.settle(0, ok({ commentsDisabled: true }))
			await loading

			expect(state.status).toBe('disabled')
		})

		it('is an error when the request failed', async () => {
			const loading = state.load()
			pages.settle(0, { kind: 'failed' })
			await loading

			expect(state).toMatchObject({ status: 'error', retryAfter: null })
		})

		it('is busy with the wait when the server asks to slow down', async () => {
			const loading = state.load()
			pages.settle(0, { kind: 'busy', retryAfter: 30 })
			await loading

			expect(state).toMatchObject({ status: 'busy', retryAfter: 30 })
		})
	})

	describe('retry', () => {
		it('loads the first page again after a failure', async () => {
			const loading = state.load()
			pages.settle(0, { kind: 'busy', retryAfter: 5 })
			await loading

			const retrying = state.retry()

			expect(state.status).toBe('loading')

			pages.settle(1, ok({ comments: [first] }))
			await retrying

			expect(state).toMatchObject({ status: 'ready', comments: [first], retryAfter: null })
		})

		it('loads the failed next page again from the same continuation', async () => {
			const loading = state.load()
			pages.settle(0, ok({ comments: [first], nextCursor: 'next' }))
			await loading

			const failing = state.loadMore()
			pages.settle(1, { kind: 'failed' })
			await failing

			expect(state.more).toBe('error')

			const retrying = state.retry()
			pages.settle(2, ok({ comments: [second] }))
			await retrying

			expect(pages.requests.at(-1)).toEqual({ sort: 'top', continuation: 'next' })
			expect(state).toMatchObject({ more: 'idle', comments: [first, second] })
		})

		it('does nothing when nothing failed', async () => {
			await state.retry()

			expect(pages.requests).toEqual([])
		})
	})

	describe('loadMore', () => {
		beforeEach(async () => {
			const loading = state.load()
			pages.settle(0, ok({ comments: [first, second], nextCursor: 'next' }))
			await loading
		})

		it('appends the next page without repeating a comment', async () => {
			const loading = state.loadMore()

			expect(state.more).toBe('loading')

			pages.settle(1, ok({ comments: [second, third], nextCursor: null }))
			await loading

			expect(state).toMatchObject({
				more: 'idle',
				comments: [first, second, third],
				continuation: null,
			})
		})

		it('does not fetch while a page is loading', async () => {
			const loading = state.loadMore()
			await state.loadMore()

			pages.settle(1, ok({ comments: [third] }))
			await loading

			expect(pages.requests).toHaveLength(2)
		})

		it('does not fetch past the last page', async () => {
			const loading = state.loadMore()
			pages.settle(1, ok({ comments: [third], nextCursor: null }))
			await loading

			await state.loadMore()

			expect(pages.requests).toHaveLength(2)
		})

		it('keeps the list when the next page is busy', async () => {
			const loading = state.loadMore()
			pages.settle(1, { kind: 'busy', retryAfter: 9 })
			await loading

			expect(state).toMatchObject({
				status: 'ready',
				more: 'busy',
				retryAfter: 9,
				comments: [first, second],
			})
		})
	})

	describe('setSort', () => {
		beforeEach(async () => {
			const loading = state.load()
			pages.settle(0, ok({ comments: [first], nextCursor: 'next' }))
			await loading
		})

		it('does nothing for the current sort', async () => {
			await state.setSort('top')

			expect(pages.requests).toHaveLength(1)
		})

		it('clears the list and loads the first page of the new sort', async () => {
			const switching = state.setSort('new')

			expect(state).toMatchObject({
				sort: 'new',
				status: 'loading',
				comments: [],
				continuation: null,
				more: 'idle',
			})

			pages.settle(1, ok({ comments: [second], commentCount: 7 }))
			await switching

			expect(pages.requests.at(-1)).toEqual({ sort: 'new', continuation: null })
			expect(state).toMatchObject({ status: 'ready', comments: [second], commentCount: 7 })
		})

		it('closes and forgets the opened threads', async () => {
			const opening = state.toggleReplies(first.id)
			pages.settle(1, ok({ comments: [reply] }))
			await opening

			const switching = state.setSort('new')
			pages.settle(2, ok({ comments: [first] }))
			await switching

			expect(state.threads).toEqual({})
		})

		it('drops a first page that arrives after the switch', async () => {
			const toNew = state.setSort('new')
			const backToTop = state.setSort('top')
			pages.settle(1, ok({ comments: [second] }))
			pages.settle(2, ok({ comments: [third] }))
			await Promise.all([toNew, backToTop])

			expect(state).toMatchObject({ sort: 'top', status: 'ready', comments: [third] })
		})

		it('drops a next page that arrives after the switch', async () => {
			const more = state.loadMore()
			const switching = state.setSort('new')

			pages.settle(2, ok({ comments: [second] }))
			pages.settle(1, ok({ comments: [third] }))
			await Promise.all([more, switching])

			expect(state).toMatchObject({ sort: 'new', more: 'idle', comments: [second] })
		})

		it('drops replies that arrive after the switch', async () => {
			const opening = state.toggleReplies(first.id)
			const switching = state.setSort('new')

			pages.settle(1, ok({ comments: [reply] }))
			pages.settle(2, ok({ comments: [first] }))
			await Promise.all([opening, switching])

			expect(state.threads).toEqual({})
		})
	})
})

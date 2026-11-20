import { describe, expect, it } from 'bun:test'

import { nativeCommentFactory, nativeCommentsFactory } from '#tests/factories/native-comment'

import { appendNew, firstPageStatus, messageStatus, waitOf } from './comments-list'

const aliceComment = nativeCommentFactory.build({ id: 'UgxAlice' })

const bobComment = nativeCommentFactory.build({ id: 'UgxBob' })

describe('comments list helpers', () => {
	describe('appendNew', () => {
		it('keeps the first occurrence of a repeated comment', () => {
			const repeated = { ...aliceComment, text: 'newer copy' }

			expect(appendNew([aliceComment], [repeated, bobComment])).toEqual([aliceComment, bobComment])
		})

		it('drops a repeat inside the incoming page itself', () => {
			expect(appendNew([], [aliceComment, aliceComment])).toEqual([aliceComment])
		})
	})

	describe('firstPageStatus', () => {
		it.each([
			[{ commentsDisabled: true, comments: [aliceComment] }, 'disabled'],
			[{ commentsDisabled: false, comments: [] }, 'empty'],
			[{ commentsDisabled: false, comments: [aliceComment] }, 'ready'],
		] as const)('maps %j to %s', ({ commentsDisabled, comments }, status) => {
			const page = nativeCommentsFactory.build({ commentsDisabled, comments: [...comments] })

			expect(firstPageStatus(page)).toBe(status)
		})
	})

	describe('messageStatus', () => {
		it.each(['empty', 'disabled', 'error', 'busy'] as const)(
			'replaces the list for %s',
			(status) => {
				expect(messageStatus(status)).toBe(status)
			},
		)

		it.each(['idle', 'loading', 'ready'] as const)('keeps the list for %s', (status) => {
			expect(messageStatus(status)).toBeNull()
		})
	})

	describe('waitOf', () => {
		it('is the busy wait', () => {
			expect(waitOf({ kind: 'busy', retryAfter: 12 })).toBe(12)
		})

		it('is null for a failure', () => {
			expect(waitOf({ kind: 'failed' })).toBeNull()
		})
	})
})

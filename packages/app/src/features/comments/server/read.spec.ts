import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	setSystemTime,
	spyOn,
	type Mock,
} from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { decodeCursor, encodeCursor } from '#/server/cursor'
import { commentDataFactory } from '#tests/factories/comment'
import { createTestDb } from '#tests/setup/db'

import * as commentsModule from './comments'
import { COMMENTS_OFF_MESSAGE, type CommentData } from './comments'
import { commentsCursor } from './cursor'
import { CommentsDisabledError } from './import'
import { readComments } from './read'
import { readList } from './store'

const videoId = 'RdCmts00001'

const top = { videoId, list: 'top' }

/* The error a read rejects with; Bun types the `rejects` matcher as void, which lint won't await. */
async function failure(read: Promise<unknown>): Promise<Error | null> {
	try {
		await read

		return null
	} catch (error) {
		return error instanceof Error
			? error
			: new Error('Rejected with a non-Error value', { cause: error })
	}
}

async function settle(): Promise<void> {
	await new Promise<void>((resolve) => {
		setTimeout(resolve, 10)
	})
}

const start = new Date('2026-06-15T12:00:00Z')

function pageOf(comments: CommentData[], continuation: string | null = null, commentCount = null) {
	return { videoId, commentCount, comments, continuation }
}

describe('readComments', () => {
	let load: Mock<typeof commentsModule.getComments>
	let { db } = createTestDb()

	beforeEach(() => {
		setSystemTime(start)
		;({ db } = createTestDb())
		load = spyOn(commentsModule, 'getComments').mockRejectedValue(new Error('unexpected load'))
	})

	afterEach(() => {
		load.mockRestore()
		setSystemTime()
	})

	describe('first read', () => {
		it('imports the first page once and then serves it from the store', async () => {
			const stored = commentDataFactory.buildList(3)
			load.mockResolvedValue({ ...pageOf(stored), commentCount: 4300 })

			const first = await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			const second = await readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(load).toHaveBeenCalledTimes(1)
			expect(load).toHaveBeenCalledWith(videoId, { continuation: null, sortBy: 'top' })
			expect(second).toEqual(first)
			expect(first).toEqual({ ...pageOf(stored), commentCount: 4300 })
		})

		it('imports a sort of its own for each sort', async () => {
			load.mockResolvedValue(pageOf(commentDataFactory.buildList(1)))

			await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			await readComments(videoId, { sortBy: 'new', continuation: null }, db)

			expect(load).toHaveBeenCalledTimes(2)
		})

		it('shares one import between concurrent reads', async () => {
			load.mockResolvedValue(pageOf(commentDataFactory.buildList(2)))

			await Promise.all([
				readComments(videoId, { sortBy: 'top', continuation: null }, db),
				readComments(videoId, { sortBy: 'top', continuation: null }, db),
			])

			expect(load).toHaveBeenCalledTimes(1)
		})

		it('fails when YouTube fails and nothing is stored', async () => {
			load.mockRejectedValue(new Error('upstream down'))

			const read = readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(await failure(read)).toHaveProperty('message', 'upstream down')
		})
	})

	describe('paging', () => {
		const firstPage = commentDataFactory.buildList(20)
		const secondPage = commentDataFactory.buildList(5)

		it('serves later pages by cursor and extends the list from YouTube when it runs out', async () => {
			load
				.mockResolvedValueOnce(pageOf(firstPage, 'yt-2'))
				.mockResolvedValueOnce(pageOf(secondPage))

			const one = await readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(one.continuation).not.toBeNull()
			expect(one.continuation?.startsWith('sv1.')).toBe(true)
			expect(decodeCursor(commentsCursor(videoId), one.continuation ?? '')).toEqual({
				list: 'top',
				offset: 20,
			})

			const two = await readComments(videoId, { sortBy: 'new', continuation: one.continuation }, db)

			expect(load).toHaveBeenLastCalledWith(videoId, { continuation: 'yt-2', sortBy: 'top' })
			expect(two).toEqual({ ...pageOf(secondPage), commentCount: null })
			expect(readList(top, db)).toMatchObject({ size: 25, continuation: null })
		})

		it('serves an already stored later page without calling YouTube', async () => {
			load
				.mockResolvedValueOnce(pageOf(firstPage, 'yt-2'))
				.mockResolvedValueOnce(pageOf(secondPage))

			const one = await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			await readComments(videoId, { sortBy: 'top', continuation: one.continuation }, db)
			await readComments(videoId, { sortBy: 'top', continuation: one.continuation }, db)

			expect(load).toHaveBeenCalledTimes(2)
		})

		it('serves what is stored when extending the list fails', async () => {
			load.mockResolvedValueOnce(pageOf(firstPage.slice(0, 3), 'yt-2'))
			load.mockRejectedValueOnce(new Error('upstream down'))

			const read = await readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(read.comments).toEqual(firstPage.slice(0, 3))
			expect(read.continuation).not.toBeNull()
		})

		it.each([
			'sv1.',
			'sv1.!!!',
			'sv1.e30',
			encodeCursor(commentsCursor(videoId), { list: 'top', offset: -1 }),
			encodeCursor(commentsCursor(videoId), { list: 'not a list', offset: 0 }),
			encodeCursor(commentsCursor('RdCmts00002'), { list: 'top', offset: 20 }),
		])('rejects the malformed or foreign cursor %p with 400', async (continuation) => {
			const read = readComments(videoId, { sortBy: 'top', continuation }, db)

			expect(await failure(read)).toMatchObject({ status: 400 })
		})
	})

	describe('replies', () => {
		const thread = commentDataFactory.build({ replies: { count: '2', continuation: 'yt-replies' } })
		const inlineThread = commentDataFactory.build({ replies: { count: '1', continuation: '' } })
		const replies = commentDataFactory.buildList(2, { runs: [{ text: 'reply' }] })

		it('points a thread at its stored replies instead of the YouTube token', async () => {
			load.mockResolvedValueOnce(pageOf([thread, inlineThread]))
			load.mockResolvedValueOnce(pageOf(replies))

			const page = await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			const cursor = page.comments[0]?.replies?.continuation ?? ''

			expect(decodeCursor(commentsCursor(videoId), cursor)).toEqual({
				list: thread.commentId,
				offset: 0,
			})
			expect(page.comments[1]?.replies).toEqual({ count: '1', continuation: '' })

			const read = await readComments(videoId, { sortBy: 'top', continuation: cursor }, db)

			expect(load).toHaveBeenLastCalledWith(videoId, { continuation: 'yt-replies', sortBy: 'top' })
			expect(read.comments).toEqual(replies)
			expect(read.commentCount).toBeNull()
			expect(read.continuation).toBeNull()
		})

		it('answers 404 for the replies of a comment that is not stored', async () => {
			const cursor = encodeCursor(commentsCursor(videoId), { list: 'UgzGone', offset: 0 })

			const read = readComments(videoId, { sortBy: 'top', continuation: cursor }, db)

			expect(await failure(read)).toMatchObject({ status: 404 })
		})
	})

	describe('raw YouTube token', () => {
		it('is served live and left out of the store', async () => {
			const live = pageOf(commentDataFactory.buildList(2), 'yt-next')
			load.mockResolvedValue(live)

			const read = await readComments(videoId, { sortBy: 'new', continuation: 'raw-token' }, db)

			expect(load).toHaveBeenCalledWith(videoId, { continuation: 'raw-token', sortBy: 'new' })
			expect(read).toEqual(live)
			expect(readList(top, db)).toBeNull()
		})
	})

	describe('stale list', () => {
		it('serves the stored page and replaces the list in the background', async () => {
			const stale = commentDataFactory.buildList(2)
			const fresh = commentDataFactory.buildList(2)
			load.mockResolvedValueOnce(pageOf(stale)).mockResolvedValueOnce(pageOf(fresh))

			await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			setSystemTime(new Date(start.getTime() + 7 * 60 * 60_000))

			const served = await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			await settle()
			const refreshed = await readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(served.comments).toEqual(stale)
			expect(refreshed.comments).toEqual(fresh)
			expect(load).toHaveBeenCalledTimes(2)
		})

		it('keeps serving the stored page when the refresh fails', async () => {
			const logged = spyOn(invariant, 'error').mockImplementation(() => {
				// Silenced: the failure is asserted through the call count.
			})

			const stale = commentDataFactory.buildList(2)
			load.mockResolvedValueOnce(pageOf(stale)).mockRejectedValueOnce(new Error('upstream down'))

			await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			setSystemTime(new Date(start.getTime() + 7 * 60 * 60_000))
			await readComments(videoId, { sortBy: 'top', continuation: null }, db)
			await settle()
			const served = await readComments(videoId, { sortBy: 'top', continuation: null }, db)

			expect(served.comments).toEqual(stale)
			expect(logged).toHaveBeenCalledTimes(1)
			logged.mockRestore()
		})
	})

	describe('comments turned off', () => {
		it('is stored, so a repeat read does not ask YouTube again', async () => {
			load.mockRejectedValue(new Error(COMMENTS_OFF_MESSAGE))

			const first = readComments(videoId, { sortBy: 'top', continuation: null }, db)
			expect(await failure(first)).toBeInstanceOf(CommentsDisabledError)

			const second = readComments(videoId, { sortBy: 'new', continuation: null }, db)
			expect(await failure(second)).toBeInstanceOf(CommentsDisabledError)

			const third = readComments(videoId, { sortBy: 'top', continuation: null }, db)
			expect(await failure(third)).toHaveProperty('message', COMMENTS_OFF_MESSAGE)

			expect(load).toHaveBeenCalledTimes(2)
		})
	})
})

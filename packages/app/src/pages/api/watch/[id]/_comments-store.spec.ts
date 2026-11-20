import {
	afterAll,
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
import { eq } from 'drizzle-orm'
import { Utils } from 'youtubei.js'

import * as commentsModule from '#/features/comments/server/comments'
import type { NativeComments } from '#/features/comments/shared/comments'
import { db } from '#/server/db'
import { videosTable } from '#/server/db/schema/youtube'
import { commentDataFactory } from '#tests/factories/comment'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './comments'

const videoId = 'cmtStore00A'

let address = 0

async function call(query = ''): Promise<Response> {
	const request = new Request(`https://video.example/api/watch/${videoId}/comments${query}`)

	const clientAddress = `198.51.100.${(address += 1)}`

	// oxlint-disable-next-line eslint/new-cap
	const response = await GET(apiContextStub(request, { params: { id: videoId }, clientAddress }))

	return response
}

async function read(response: Response): Promise<NativeComments> {
	const body: unknown = await response.json()

	// SAFETY: the route under test answers the native comments document.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Typing a parsed test response.
	return body as NativeComments
}

async function page(query = ''): Promise<NativeComments> {
	const body = await read(await call(query))

	return body
}

function pageAfter(body: NativeComments): string {
	return `?cursor=${encodeURIComponent(body.nextCursor ?? '')}`
}

describe('GET /api/watch/:id/comments (store)', () => {
	const firstPage = commentDataFactory.buildList(20)
	const secondPage = commentDataFactory.buildList(5)
	let load: Mock<typeof commentsModule.getComments>

	afterAll(() => {
		db.delete(videosTable).where(eq(videosTable.id, videoId)).run()
	})

	beforeEach(() => {
		/* The comments, lists and items of this spec's video go with its row. */
		db.delete(videosTable).where(eq(videosTable.id, videoId)).run()
		setSystemTime(new Date('2026-06-15T12:00:00Z'))
		load = spyOn(commentsModule, 'getComments')
	})

	afterEach(() => {
		load.mockRestore()
		setSystemTime()
	})

	it('pages through a list by its cursor and extends it from YouTube once', async () => {
		load.mockResolvedValueOnce({
			videoId,
			commentCount: 25,
			comments: firstPage,
			continuation: 'yt-2',
		})
		load.mockResolvedValueOnce({
			videoId,
			commentCount: null,
			comments: secondPage,
			continuation: null,
		})

		const one = await page()
		const two = await page(pageAfter(one))
		const again = await page(pageAfter(one))

		expect(one.comments.map(({ id }) => id)).toEqual(firstPage.map(({ commentId }) => commentId))
		expect(one.commentCount).toBe(25)
		expect(one.nextCursor).toStartWith('sv1.')
		expect(two).toMatchObject({ commentCount: null, nextCursor: null })
		expect(two.comments).toHaveLength(5)
		expect(again).toEqual(two)
		expect(load).toHaveBeenCalledTimes(2)
	})

	it("keeps a comment's published time fixed between reads", async () => {
		const timedComment = commentDataFactory.build({
			publishedText: '8 seconds ago',
			publishedAt: new Date('2026-06-15T11:59:52Z'),
		})

		load.mockResolvedValueOnce({
			videoId,
			commentCount: 1,
			comments: [timedComment],
			continuation: null,
		})

		const first = await page()
		setSystemTime(new Date('2026-06-15T12:00:08Z'))
		const second = await page()

		expect(first.comments[0]?.published).toBe('2026-06-15T11:59:52.000Z')
		expect(second.comments[0]?.published).toBe(first.comments[0]?.published)
	})

	it('pages a thread through its repliesCursor', async () => {
		const thread = commentDataFactory.build({ replies: { count: '2', continuation: 'yt-replies' } })
		const replies = commentDataFactory.buildList(2)
		load.mockResolvedValueOnce({
			videoId,
			commentCount: null,
			comments: [thread],
			continuation: null,
		})
		load.mockResolvedValueOnce({
			videoId,
			commentCount: null,
			comments: replies,
			continuation: null,
		})

		const comments = await page()
		const cursor = comments.comments[0]?.repliesCursor ?? ''
		const body = await page(`?cursor=${encodeURIComponent(cursor)}`)

		expect(load).toHaveBeenLastCalledWith(videoId, { continuation: 'yt-replies', sortBy: 'top' })
		expect(body).toMatchObject({ commentCount: null, nextCursor: null })
		expect(body.comments.map(({ id }) => id)).toEqual(replies.map(({ commentId }) => commentId))
	})

	it.each(['sv1.', 'sv1.%21%21', `sv1.${btoa('{"l":"top","o":-1}')}`])(
		'answers 400 INVALID_CURSOR for the malformed cursor %p',
		async (cursor) => {
			const response = await call(`?cursor=${cursor}`)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
			expect(load).not.toHaveBeenCalled()
		},
	)

	it('serves the stored page when YouTube fails after the list went stale', async () => {
		load.mockResolvedValueOnce({
			videoId,
			commentCount: 3,
			comments: firstPage.slice(0, 3),
			continuation: null,
		})

		const fresh = await page()
		setSystemTime(new Date('2026-06-15T20:00:00Z'))
		load.mockRejectedValue(new Utils.InnertubeError('Request failed with status code 429'))

		const logged = spyOn(invariant, 'error').mockImplementation(() => {
			// The failed background refresh is expected.
		})

		const response = await call()
		const served = await read(response)

		expect(response.status).toBe(200)
		expect(served.comments.map(({ id }) => id)).toEqual(fresh.comments.map(({ id }) => id))
		logged.mockRestore()
	})

	it('answers a stored comments-off list without asking YouTube again', async () => {
		load.mockRejectedValue(new Utils.InnertubeError(commentsModule.COMMENTS_OFF_MESSAGE))

		const disabled = {
			commentsDisabled: true,
			commentCount: null,
			comments: [],
			nextCursor: null,
		}

		expect(await page()).toEqual(disabled)
		expect(await page('?sort=new')).toEqual(disabled)
		expect(load).toHaveBeenCalledTimes(2)

		expect(await page()).toEqual(disabled)
		expect(load).toHaveBeenCalledTimes(2)
	})
})

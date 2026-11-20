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

import { eq } from 'drizzle-orm'
import { Utils } from 'youtubei.js'

import * as commentsModule from '#/features/comments/server/comments'
import { db } from '#/server/db'
import { videosTable } from '#/server/db/schema/youtube'
import { LIMITS } from '#/server/limits'
import { CircuitOpenError, UpstreamHttpError } from '#/server/upstream'
import { commentDataFactory } from '#tests/factories/comment'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './comments'

const videoId = 'cmtRoute00A'

const RAW_HOSTS = /ytimg\.com|googleusercontent\.com|ggpht\.com\/|\/img\//u

let address = 0

async function call(query = '', clientAddress = `192.0.2.${(address += 1)}`) {
	const request = new Request(`https://video.example/api/watch/${videoId}/comments${query}`)

	// oxlint-disable-next-line eslint/new-cap
	const response = await GET(apiContextStub(request, { params: { id: videoId }, clientAddress }))

	return response
}

describe('GET /api/watch/:id/comments', () => {
	afterAll(() => {
		db.delete(videosTable).where(eq(videosTable.id, videoId)).run()
	})

	beforeEach(() => {
		/* The comments, lists and items of this spec's video go with its row. */
		db.delete(videosTable).where(eq(videosTable.id, videoId)).run()
	})

	afterEach(() => {
		setSystemTime()
	})

	describe('with a page of comments', () => {
		const chefComment = commentDataFactory.build({
			author: '@chef',
			authorId: 'UCchef0000000000000000',
			authorHandle: 'chef',
			authorImage: 'https://yt3.ggpht.com/avatar=s88-c-k',
			verified: true,
			authorIsChannelOwner: true,
			sponsorIconUrl: 'https://yt3.ggpht.com/badge',
			hearted: true,
			isPinned: true,
			likeCount: '1.2K',
			content: 'Jump to 0:42 or see https://example.com now',
			runs: [
				{ text: 'Jump to ' },
				{ text: '0:42', url: '/watch?v=dQw4w9WgXcQ&t=42s', startSeconds: 42 },
				{ text: ' or see ' },
				{ text: 'https://example.com', url: 'https://example.com' },
				{ text: ' now' },
			],
			publishedText: '2 years ago (edited)',
			publishedAt: new Date('2024-06-15T12:00:00Z'),
			replies: { count: '4', continuation: 'replies-token' },
		})

		const inlineRepliesComment = commentDataFactory.build({
			publishedText: 'a while back',
			replies: { count: '1', continuation: '' },
		})

		const replyWithStrayToken = commentDataFactory.build({
			replies: { count: '0', continuation: 'stray-token' },
		})

		const emptyComment = commentDataFactory.build({ content: '', runs: [] })

		let load: Mock<typeof commentsModule.getComments>

		beforeEach(() => {
			setSystemTime(new Date('2026-06-15T12:00:00Z'))

			/* The first page is imported; extending the short list then fails, so it is served as stored. */
			load = spyOn(commentsModule, 'getComments')
				.mockResolvedValueOnce({
					videoId,
					commentCount: 12_345,
					comments: [chefComment, inlineRepliesComment, replyWithStrayToken, emptyComment],
					continuation: 'next-token',
				})
				.mockRejectedValue(new Error('upstream down'))
		})

		afterEach(() => {
			load.mockRestore()
		})

		it('answers the native comment shape with a signed avatar and no raw host', async () => {
			const response = await call()
			const body = await response.json()

			expect(response.status).toBe(200)

			expect(body).toMatchObject({
				commentsDisabled: false,
				commentCount: 12_345,
				comments: [
					{
						id: chefComment.commentId,
						author: {
							channelId: 'UCchef0000000000000000',
							handle: 'chef',
							name: '@chef',
							isVerified: true,
						},
						isChannelOwner: true,
						isPinned: true,
						isHearted: true,
						isMember: true,
						text: 'Jump to 0:42 or see https://example.com now',
						runs: chefComment.runs,
						publishedText: '2 years ago',
						published: '2024-06-15T12:00:00.000Z',
						isEdited: true,
						likeCount: 1200,
						replyCount: 4,
					},
					{
						author: { avatarUrl: null },
						published: null,
						isEdited: false,
						replyCount: 1,
						repliesCursor: null,
					},
					{ replyCount: 0, repliesCursor: null },
					{ text: '', runs: [], repliesCursor: null },
				],
			})

			expect(JSON.stringify(body)).toMatch(/"nextCursor":"sv1\./u)
			expect(JSON.stringify(body)).toMatch(/"repliesCursor":"sv1\./u)
			expect(JSON.stringify(body)).toMatch(/"avatarUrl":"[^"]*\/ggpht\/.*=s176\?sve=\d+&sigh=/u)
			expect(JSON.stringify(body)).not.toMatch(RAW_HOSTS)
		})

		it('imports the top page by default, and the list named by `sort`', async () => {
			load.mockReset().mockResolvedValue({
				videoId,
				commentCount: null,
				comments: [],
				continuation: null,
			})

			await call()
			await call('?sort=new')

			expect(load.mock.calls).toEqual([
				[videoId, { continuation: null, sortBy: 'top' }],
				[videoId, { continuation: null, sortBy: 'new' }],
			])
		})

		it('answers 400 BAD_REQUEST for an unknown sort', async () => {
			const response = await call('?sort=hot')

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } })
			expect(load).not.toHaveBeenCalled()
		})

		/* A raw YouTube token was served live before the redesign; only this list's own cursors page it now. */
		it.each(['?cursor=', '?cursor=page-token', `?cursor=${'a'.repeat(4097)}`])(
			'answers 400 INVALID_CURSOR for %#',
			async (query) => {
				const response = await call(query)

				expect(response.status).toBe(400)
				expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
				expect(load).not.toHaveBeenCalled()
			},
		)

		it('answers 429 with Retry-After once the bucket is empty', async () => {
			const statuses: number[] = []

			for (let index = 0; index < LIMITS.search.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await call('', '192.0.2.200')

				statuses.push(response.status)
			}

			const limited = await call('', '192.0.2.200')

			expect(statuses.every((status) => status === 200)).toBe(true)
			expect(limited.status).toBe(429)
			expect(limited.headers.get('Retry-After')).toBeString()
			expect(await limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
		})
	})

	describe('when the loader fails', () => {
		let load: Mock<typeof commentsModule.getComments>

		beforeEach(() => {
			load = spyOn(commentsModule, 'getComments')
		})

		afterEach(() => {
			load.mockRestore()
		})

		it('answers 200 with the disabled document when YouTube returns no comments page', async () => {
			load.mockRejectedValue(new Utils.InnertubeError(commentsModule.COMMENTS_OFF_MESSAGE))

			const response = await call()

			expect(response.status).toBe(200)

			expect(await response.json()).toEqual({
				commentsDisabled: true,
				commentCount: null,
				comments: [],
				nextCursor: null,
			})
		})

		it.each([
			['an open circuit', new CircuitOpenError('innertube-browse')],
			['an upstream HTTP error', new UpstreamHttpError(404)],
			['a youtubei 429', new Utils.InnertubeError('Request failed with status code 429')],
			['a youtubei 503', new Utils.InnertubeError('Request failed with status code 503')],
		])('answers 503 RATE_LIMITED with Retry-After for %s', async (_name, failure) => {
			load.mockRejectedValue(failure)

			const response = await call()

			expect(response.status).toBe(503)
			expect(response.headers.get('Retry-After')).toBe('60')
			expect(await response.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
		})

		it('answers 500 INTERNAL_ERROR for any other error', async () => {
			load.mockRejectedValue(new Error('boom'))

			const response = await call()

			expect(response.status).toBe(500)
			expect(await response.json()).toMatchObject({ error: { code: 'INTERNAL_ERROR' } })
		})
	})
})

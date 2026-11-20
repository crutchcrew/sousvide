import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { WATCH_PARTS } from '#/features/player/api'
import * as resolve from '#/features/player/server/resolve'
import { deferred, spyOnWatchLookups } from '#/features/player/server/watch-document-test-harness'
import { tickets } from '#/server/auth/token-service'
import * as sponsorblock from '#/server/sponsorblock'
import * as videos from '#/server/video'
import { YoutubeBlockedError } from '#/server/youtube'
import { userFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'

import { GET } from './[id]'
import { freshCall, mode, send, type Call } from './_spec-helpers'

describe('GET /api/watch/:id', () => {
	let call = freshCall()

	// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as is.
	function get(overrides: Partial<Call> = {}) {
		return send(GET, { ...call, ...overrides })
	}

	beforeEach(() => {
		call = freshCall()
		spyOnWatchLookups(call.videoId)
		mode('public')
	})

	afterEach(() => {
		mock.restore()
	})

	/* Private mode: the central gate answers an anonymous caller 401 before the handler runs. */
	describeAuthz([
		{ method: 'GET', path: '/api/watch/bad', handler: GET, params: { id: 'bad' }, open: true },
	])

	describe('the document', () => {
		it('answers every part, uncached, for a signed-in caller', async () => {
			const { response, body } = await get({ user: userFactory.build() })

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(Object.keys(body)).toEqual(['id', ...WATCH_PARTS, 'pending', 'errors'])
			expect(body).toMatchObject({
				id: call.videoId,
				video: { title: 'Transformers' },
				viewer: { rating: 1, playlists: [] },
				playback: { mode: 'direct' },
				ticket: null,
				pending: [],
				errors: {},
			})
		})

		it.each(WATCH_PARTS.map((part) => [part]))('answers %s alone', async (part) => {
			const ticket = tickets.signTicket(call.videoId, call.address)
			const { body } = await get({ query: `?parts=${part}`, ticket })

			expect(Object.keys(body)).toEqual(['id', part, 'pending', 'errors'])
			expect(body).toMatchObject({ pending: [], errors: {} })
		})

		it("answers the parts named, in the document's order", async () => {
			const { body } = await get({ query: '?parts=segments,video' })

			expect(Object.keys(body)).toEqual(['id', 'video', 'segments', 'pending', 'errors'])
		})

		it('passes the protocol to the resolver', async () => {
			await get({ query: '?parts=playback&protocol=sabr', user: userFactory.build() })

			expect(resolve.resolvePlayback).toHaveBeenCalledWith(call.videoId, 'sabr')
		})

		it('lists a part as pending when its third party is slower than the budget', async () => {
			spyOn(sponsorblock, 'getSponsorBlockSegments').mockReturnValue(deferred<never>().promise)

			const { body } = await get({ query: '?parts=video,segments' })

			expect(body).toMatchObject({
				video: { title: 'Transformers' },
				segments: null,
				pending: ['segments'],
				errors: {},
			})
		})
	})

	describe('a bad request', () => {
		it.each([
			{ name: 'an invalid id', videoId: 'bad', query: '', code: 'INVALID_VIDEO_ID' },
			{ name: 'an unknown part', query: '?parts=video,formats', code: 'BAD_REQUEST' },
			{ name: 'an empty parts list', query: '?parts=', code: 'BAD_REQUEST' },
			{ name: 'an unknown protocol', query: '?parts=playback&protocol=rtmp', code: 'BAD_REQUEST' },
		])('answers 400 for $name', async ({ videoId, query, code }) => {
			const { response, body } = await get({ videoId: videoId ?? call.videoId, query })

			expect({ status: response.status, body }).toMatchObject({
				status: 400,
				body: { error: { code } },
			})
			expect(videos.getVideoInfo).not.toHaveBeenCalled()
		})
	})

	describe('when the video cannot be loaded', () => {
		it('answers 404 for a video YouTube does not have', async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(
				new videos.UnavailableVideoError(call.videoId),
			)

			const { response, body } = await get()

			expect({ status: response.status, body }).toMatchObject({
				status: 404,
				body: { error: { code: 'VIDEO_NOT_FOUND' } },
			})
		})

		it('answers 503 with Retry-After while YouTube blocks this server', async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(new YoutubeBlockedError('Sign in'))

			const { response, body } = await get()

			expect({
				status: response.status,
				retryAfter: response.headers.get('Retry-After'),
				body,
			}).toMatchObject({ status: 503, retryAfter: '60', body: { error: { code: 'RATE_LIMITED' } } })
		})

		it('answers 502 when YouTube fails', async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(new Error('boom'))
			spyOn(console, 'error').mockReturnValue()

			const { response, body } = await get()

			expect({ status: response.status, body }).toMatchObject({
				status: 502,
				body: { error: { code: 'UPSTREAM' } },
			})
		})
	})
})

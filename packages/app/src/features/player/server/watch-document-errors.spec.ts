import { describe, expect, it, spyOn } from 'bun:test'

import * as channels from '#/server/channel'
import * as videos from '#/server/video'
import * as documents from '#/server/video-document'
import * as watchNext from '#/server/watch-next'
import { YoutubeBlockedError } from '#/server/youtube'
import { videoInfoFactory } from '#tests/factories/video'
import { documentPlayerFactory } from '#tests/factories/video-document'

import * as liveViewers from './live-viewers'
import * as resolve from './resolve'
import { setupWatchDocumentTests } from './watch-document-test-harness'

describe('loadWatchDocument errors', () => {
	const { load, loaded, videoId: currentVideoId } = setupWatchDocumentTests()

	describe('when a part fails', () => {
		it('keeps video and playback when /next is missing without requesting it again', async () => {
			const base = documents.parseVideoDocument(documentPlayerFactory.build(), {}, null)
			spyOn(documents, 'getVideoDocument').mockResolvedValue({ ...base, nextMissing: true })
			const next = spyOn(watchNext, 'getWatchNext')
			spyOn(console, 'error').mockReturnValue()

			const document = await loaded()

			expect(document).toMatchObject({
				video: { title: 'Transformers' },
				playback: { mode: 'direct' },
				related: null,
				errors: { related: { code: 'UPSTREAM' } },
			})
			expect(next).not.toHaveBeenCalled()
		})

		it("nulls playback with YouTube's reason for an unplayable video", async () => {
			spyOn(resolve, 'resolvePlayback').mockRejectedValue(
				new resolve.UnplayableError('Private video'),
			)

			const document = await loaded()

			expect(document).toMatchObject({
				video: { title: 'Transformers' },
				playback: null,
				errors: { playback: { code: 'UNPLAYABLE', message: 'Private video' } },
			})
		})

		it('reports an upcoming stream as UPCOMING, in the words of its playability reason', async () => {
			const reason = 'This live event will begin in 29 hours.'

			const upcoming = documentPlayerFactory.build({
				playabilityStatus: { status: 'LIVE_STREAM_OFFLINE', reason },
				videoDetails: { videoId: currentVideoId(), isUpcoming: true },
			})

			spyOn(documents, 'getVideoDocument').mockResolvedValue(
				documents.parseVideoDocument(upcoming, {}, null),
			)

			spyOn(resolve, 'resolvePlayback').mockRejectedValue(new resolve.UnplayableError('Offline'))

			const document = await loaded()

			expect(document).toMatchObject({
				video: { live: { upcoming: true }, playability: { status: 'ok', reason } },
				playback: null,
				errors: { playback: { code: 'UPCOMING', message: reason } },
			})
		})

		it("reports YouTube's bot check on playback as BLOCKED", async () => {
			spyOn(resolve, 'resolvePlayback').mockRejectedValue(new YoutubeBlockedError('Sign in'))

			const { errors } = await loaded(null, { parts: ['playback'] })

			expect(errors.playback?.code).toBe('BLOCKED')
		})

		it('reports any other playback failure as UPSTREAM and keeps the rest', async () => {
			spyOn(resolve, 'resolvePlayback').mockRejectedValue(new Error('boom'))
			spyOn(console, 'error').mockReturnValue()

			const document = await loaded()

			expect(document).toMatchObject({
				video: { title: 'Transformers' },
				playback: null,
				errors: { playback: { code: 'UPSTREAM' } },
			})
		})

		it('plays without a progressive format when the video document fails', async () => {
			spyOn(documents, 'getVideoDocument').mockRejectedValue(new Error('boom'))

			const document = await loaded(null, { parts: ['playback'] })

			expect(document).toMatchObject({
				playback: { mode: 'direct', progressive: null },
				errors: {},
			})
		})

		it('reports a failed live lookup as an error, never as a null count', async () => {
			spyOn(videos, 'getVideoInfo').mockResolvedValue(
				videoInfoFactory.build({ id: currentVideoId(), isLive: true, type: 'livestream' }),
			)

			spyOn(liveViewers, 'getLiveStatus').mockRejectedValue(new Error('boom'))
			spyOn(console, 'error').mockReturnValue()

			const document = await loaded(null, { parts: ['counts'] })

			expect(document).toMatchObject({ counts: null, errors: { counts: { code: 'UPSTREAM' } } })
		})

		it('names the channel from the video when the channel page fails', async () => {
			spyOn(channels, 'getChannelInfo').mockRejectedValue(new Error('boom'))

			const { channel, errors } = await loaded(null, { parts: ['channel'] })

			expect({ channel, errors }).toMatchObject({
				channel: {
					id: 'UC0000000000000000000000',
					name: 'Science',
					handle: null,
					avatarUrl: null,
				},
				errors: {},
			})
		})
	})

	describe('when the video itself fails', () => {
		it('answers null for a video YouTube does not have', async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(
				new videos.UnavailableVideoError(currentVideoId()),
			)

			expect(await load()).toBeNull()
		})

		it("answers blocked for YouTube's bot check", async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(new YoutubeBlockedError('Sign in'))

			expect(await load()).toBe('blocked')
		})

		it('answers upstream when the video document fails', async () => {
			spyOn(documents, 'getVideoDocument').mockRejectedValue(new Error('boom'))
			spyOn(console, 'error').mockReturnValue()

			expect(await load(null, { parts: ['video'] })).toBe('upstream')
		})
	})
})

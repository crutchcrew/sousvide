import { describe, expect, it, spyOn } from 'bun:test'

import type { ResolvedPlayback } from '@sousvide/player/playback'

import * as channels from '#/server/channel'
import * as dearrow from '#/server/dearrow'
import * as dislikeCounts from '#/server/dislikes'
import * as sponsorblock from '#/server/sponsorblock'
import * as videos from '#/server/video'
import * as documents from '#/server/video-document'
import { userFactory } from '#tests/factories/user'
import { videoInfoFactory } from '#tests/factories/video'
import { recommendedVideoFactory } from '#tests/factories/video-document'

import * as liveViewers from './live-viewers'
import * as resolve from './resolve'
import { deferred, playback, segment, setupWatchDocumentTests } from './watch-document-test-harness'

describe('the watch document time budget', () => {
	const { loaded, videoId: currentVideoId } = setupWatchDocumentTests()

	describe('the time budget', () => {
		it('leaves slow segments and dislikes behind, lists them as pending and never waits past the budget', async () => {
			spyOn(sponsorblock, 'getSponsorBlockSegments').mockReturnValue(deferred<never>().promise)
			spyOn(dislikeCounts, 'getDislikeCount').mockReturnValue(deferred<never>().promise)

			const started = performance.now()
			const document = await loaded(null, { budgetMs: 40 })
			const elapsed = performance.now() - started

			expect(document).toMatchObject({
				video: { title: 'Transformers' },
				counts: { views: 1234, likes: 99, dislikes: null },
				segments: null,
				pending: ['counts', 'segments'],
				errors: {},
			})

			expect(elapsed).toBeLessThan(500)
		})

		it('keeps the original title when DeArrow misses the budget, and lists it as pending', async () => {
			spyOn(dearrow, 'getDeArrowBranding').mockReturnValue(deferred<never>().promise)

			expect(await loaded(null, { parts: ['video', 'dearrow'], budgetMs: 20 })).toMatchObject({
				video: { title: 'Transformers' },
				dearrow: null,
				pending: ['dearrow'],
				errors: {},
			})
		})

		it('looks up the title of the picked recommendation only, and waits no longer than the budget', async () => {
			const document = await documents.getVideoDocument(currentVideoId())

			spyOn(documents, 'getVideoDocument').mockResolvedValue({
				...document,
				recommended: ['related0001', 'related0002', 'related0003'].map((videoId) =>
					recommendedVideoFactory.build({ videoId, title: 'As uploaded' }),
				),
			})

			const branding = { title: 'Voted', thumbnailTime: null, casualVotes: [] }

			const lookup = spyOn(dearrow, 'getDeArrowBranding').mockResolvedValue(
				new Map([['related0002', branding]]),
			)

			const options = { parts: ['related'], pickRelated: () => 'related0002' } as const

			expect(await loaded(null, options)).toMatchObject({
				related: [{ id: 'related0002', title: 'Voted', originalTitle: 'As uploaded' }],
			})
			// No budget of the lookup's own: a list's would end it before the document's does.
			expect(lookup.mock.calls.map(([videoIds, , budgetMs]) => [videoIds, budgetMs])).toEqual([
				[['related0002'], undefined],
			])

			lookup.mockReturnValue(deferred<never>().promise)

			expect(await loaded(null, { ...options, budgetMs: 20 })).toMatchObject({
				related: [{ id: 'related0002', title: 'As uploaded' }],
				pending: ['related'],
			})
		})

		it('takes a slow lookup that lands while the rest is still loading', async () => {
			const slowPlayback = deferred<ResolvedPlayback>()
			const slowSegments = deferred<[typeof segment]>()

			spyOn(resolve, 'resolvePlayback').mockReturnValue(slowPlayback.promise)
			spyOn(sponsorblock, 'getSponsorBlockSegments').mockReturnValue(slowSegments.promise)

			const pendingDocument = loaded(null, { parts: ['playback', 'segments'], budgetMs: 0 })

			setTimeout(() => {
				slowSegments.resolve([segment])
			}, 20)

			setTimeout(() => {
				slowPlayback.resolve({ ...playback, videoId: currentVideoId() })
			}, 40)

			expect(await pendingDocument).toMatchObject({ segments: [segment], pending: [] })
		})

		it('waits for the slow lookups when nothing else was asked for', async () => {
			const slowSegments = deferred<[typeof segment]>()

			spyOn(sponsorblock, 'getSponsorBlockSegments').mockReturnValue(slowSegments.promise)

			const pendingDocument = loaded(null, { parts: ['segments'], budgetMs: 0 })

			setTimeout(() => {
				slowSegments.resolve([segment])
			}, 30)

			expect(await pendingDocument).toMatchObject({ segments: [segment], pending: [] })
		})

		it('never waits for a live count that is still out, and says so', async () => {
			spyOn(videos, 'getVideoInfo').mockResolvedValue(
				videoInfoFactory.build({
					id: currentVideoId(),
					title: 'Stream',
					isLive: true,
					type: 'livestream',
				}),
			)

			spyOn(liveViewers, 'getLiveStatus').mockReturnValue(deferred<never>().promise)

			const document = await loaded(null, { parts: ['video', 'counts'], budgetMs: 10_000 })

			expect(document).toMatchObject({
				counts: { liveViewers: null, liveTitle: 'Stream', dislikes: 3 },
				pending: ['counts'],
			})
		})

		it('answers the channel from the video when its page is late, and lists it as pending', async () => {
			const document = await documents.getVideoDocument(currentVideoId())

			spyOn(documents, 'getVideoDocument').mockResolvedValue({
				...document,
				authorThumbnail: 'https://yt3.ggpht.com/author=s48',
				subCountText: '1.2M subscribers',
			})

			spyOn(channels, 'getChannelInfo').mockReturnValue(deferred<never>().promise)

			const { channel, pending } = await loaded(null, { parts: ['video', 'channel'], budgetMs: 20 })

			expect({ channel, pending }).toMatchObject({
				channel: {
					id: 'UC0000000000000000000000',
					handle: null,
					name: 'Science',
					subscribers: 1_200_000,
					verified: true,
				},
				pending: ['channel'],
			})

			expect(channel?.avatarUrl).toStartWith('https://video.example/ggpht/author=s176?')
		})

		it('waits for the channel page when the channel is all that was asked for', async () => {
			const slowPage = deferred<Awaited<ReturnType<typeof channels.getChannelInfo>>>()
			const page = await channels.getChannelInfo('UC0000000000000000000000')

			spyOn(channels, 'getChannelInfo').mockReturnValue(slowPage.promise)

			const pendingDocument = loaded(null, { parts: ['channel'], budgetMs: 0 })

			setTimeout(() => {
				slowPage.resolve(page)
			}, 30)

			expect(await pendingDocument).toMatchObject({ channel: { handle: 'science' }, pending: [] })
		})

		it('skips the lookups a viewer turned off', async () => {
			const viewer = userFactory.build()
			viewer.preferences = {
				...viewer.preferences,
				showDislikes: false,
				sponsorblock: false,
				dearrowTitles: false,
			}

			const document = await loaded(viewer, { parts: ['counts', 'segments', 'dearrow'] })

			expect(document).toMatchObject({
				counts: { dislikes: null },
				segments: null,
				dearrow: null,
				pending: [],
			})
			expect(dislikeCounts.getDislikeCount).not.toHaveBeenCalled()
			expect(sponsorblock.getSponsorBlockSegments).not.toHaveBeenCalled()
			expect(dearrow.getDeArrowBranding).not.toHaveBeenCalled()
		})
	})
})

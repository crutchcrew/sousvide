import { describe, expect, it, spyOn } from 'bun:test'

import * as videos from '#/server/video'
import * as documents from '#/server/video-document'
import * as watchNext from '#/server/watch-next'
import { userFactory } from '#tests/factories/user'
import { videoInfoFactory } from '#tests/factories/video'
import { documentPlayerFactory } from '#tests/factories/video-document'

import { WATCH_PARTS, type WatchPart } from '../api'
import * as innertube from './innertube'
import * as liveViewers from './live-viewers'
import * as resolve from './resolve'
import {
	deferred,
	heatmap,
	ORIGIN,
	progressiveFormat,
	segment,
	setupWatchDocumentTests,
} from './watch-document-test-harness'

describe('loadWatchDocument', () => {
	const { lookups, loaded, videoId: currentVideoId } = setupWatchDocumentTests()

	it('warms the playback client only for an allowed video part', async () => {
		const warm = spyOn(innertube, 'warmUpPlaybackClient').mockImplementation(() => {
			/* Keep the warm-up isolated from external services and test output. */
		})

		await loaded(null, { parts: ['video'] })
		expect(warm).toHaveBeenCalledTimes(1)
		await loaded(null, { parts: ['preferences'] })
		await loaded(null, {
			parts: ['video'],
			gate: {
				ticket: null,
				refused: { video: { code: 'TICKET_REQUIRED', message: 'Ticket required' } },
			},
		})
		expect(warm).toHaveBeenCalledTimes(1)
	})

	describe('with every part', () => {
		it('answers the whole document for a signed-in viewer', async () => {
			const document = await loaded(userFactory.build())

			expect(document).toMatchObject({
				id: currentVideoId(),
				video: {
					title: 'Transformers',
					lengthSeconds: 60,
					keywords: ['science'],
					genre: 'Education',
					published: '2026-01-01',
					type: 'video',
					live: null,
					chapters: [
						{ title: 'Intro', start: 0 },
						{ title: 'Attention', start: 30 },
					],
					aiLabel: true,
					license: 'Creative Commons',
					familySafe: true,
					captions: [{ name: 'English', languageCode: 'en', kind: '' }],
					storyboard: {
						width: 160,
						height: 90,
						sheetUrl: `/player/${currentVideoId()}/storyboard/{sheet}`,
					},
					heatmap,
					playability: { status: 'ok', reason: null },
				},
				channel: {
					id: 'UC0000000000000000000000',
					handle: 'science',
					name: 'Science',
					subscribers: 5000,
					verified: true,
				},
				counts: {
					views: 1234,
					likes: 99,
					dislikes: 3,
					liveViewers: null,
					liveTitle: 'Transformers',
				},
				viewer: { rating: 1, progress: 12, resumeAt: 12, subscribed: true, playlists: ['WL'] },
				preferences: { seekStep: 10, sponsorblock: true },
				playback: {
					videoId: currentVideoId(),
					mode: 'direct',
					progressive: { mimeType: progressiveFormat.mimeType, width: 640, height: 360 },
				},
				ticket: null,
				segments: [segment],
				related: [{ id: 'related0001', views: 1200, channel: { displayName: 'Related author' } }],
				comments: { count: 7 },
				pending: [],
				errors: {},
			})
		})

		it('signs every image and media URL on its own origin', async () => {
			const { video, channel, playback: play, related } = await loaded()

			const urls = [
				video?.thumbnails.hqdefault,
				video?.thumbnails.hq720,
				video?.thumbnails.maxresdefault,
				channel?.avatarUrl,
				play?.progressive?.url,
				related?.[0]?.thumbnailUrl,
			]

			expect(urls.map((url) => new URL(url ?? '').origin)).toEqual(urls.map(() => ORIGIN))
			expect(JSON.stringify([video, channel, play, related])).not.toMatch(
				/https?:\/\/[\w.-]*(?:googlevideo|ytimg|ggpht)\.com/u,
			)
		})

		it('describes a live stream, with ISO times', async () => {
			const document = await documents.getVideoDocument(currentVideoId())

			spyOn(documents, 'getVideoDocument').mockResolvedValue({
				...document,
				liveNow: true,
				startedAt: '2026-11-14T10:00:00.000Z',
				premiereTimestamp: 1_794_650_400,
			})

			const { video } = await loaded(null, { parts: ['video'] })

			expect(video).toMatchObject({
				live: {
					now: true,
					upcoming: false,
					postLiveDvr: false,
					startedAt: '2026-11-14T10:00:00.000Z',
					scheduledAt: '2026-11-14T10:00:00.000Z',
				},
				chapters: [],
				heatmap: null,
			})
		})

		it("carries the playability verdict of a members-only video, in YouTube's words", async () => {
			const reason = 'Join this channel to get access to members-only content.'

			const membersOnly = documentPlayerFactory.build({
				playabilityStatus: {
					status: 'UNPLAYABLE',
					reason,
					errorScreen: { playerLegacyDesktopYpcOfferRenderer: { offerId: 'sponsors_only_video' } },
				},
			})

			spyOn(documents, 'getVideoDocument').mockResolvedValue(
				documents.parseVideoDocument(membersOnly, {}, null),
			)

			const { video } = await loaded(null, { parts: ['video'] })

			expect(video?.playability).toEqual({ status: 'members_only', reason })
		})

		it('has no viewer for an anonymous caller', async () => {
			const document = await loaded(null)

			expect(document.viewer).toBeNull()
			expect(lookups.playlists).not.toHaveBeenCalled()
		})

		it('names images the way the caller asks', async () => {
			const { video, channel } = await loaded(null, {
				parts: ['video', 'channel'],
				images: {
					avatar: (url) => (url === null ? null : `/img/usr/${url.length}`),
					thumbnail: (id, name) => `/img/${id}/${name}.jpg`,
				},
			})

			expect({ thumbnails: video?.thumbnails, avatar: channel?.avatarUrl }).toEqual({
				thumbnails: {
					hqdefault: `/img/${currentVideoId()}/hqdefault.jpg`,
					hq720: `/img/${currentVideoId()}/hq720.jpg`,
					maxresdefault: `/img/${currentVideoId()}/maxresdefault.jpg`,
				},
				avatar: '/img/usr/32',
			})
		})
	})

	describe('with one part', () => {
		it.each(WATCH_PARTS.map((part) => [part]))('answers %s alone', async (part) => {
			const document = await loaded(userFactory.build(), { parts: [part] })

			/* What a client sees as JSON: a part nobody asked for is left out. */
			const present = Object.entries(document).flatMap(([name, value]) =>
				value === undefined ? [] : [name],
			)

			expect(present.toSorted()).toEqual(['errors', 'id', 'pending', part].toSorted())
			expect(document).toMatchObject({ pending: [], errors: {} })
		})

		it.each<[WatchPart, string]>([
			['playback', 'getVideoInfo'],
			['segments', 'getVideoInfo'],
			['segments', 'getVideoDocument'],
			['counts', 'getVideoDocument'],
			['preferences', 'getVideoInfo'],
			['ticket', 'getVideoDocument'],
		])('loads nothing %s does not need (%s)', async (part, lookup) => {
			await loaded(null, { parts: [part] })

			const spy = lookup === 'getVideoInfo' ? videos.getVideoInfo : documents.getVideoDocument

			expect(spy).not.toHaveBeenCalled()
		})

		it('asks YouTube for a live count only when the video is live', async () => {
			await loaded(null, { parts: ['counts'] })

			expect(liveViewers.getLiveStatus).not.toHaveBeenCalled()
		})

		it('answers the live count and the current title of a live video', async () => {
			spyOn(videos, 'getVideoInfo').mockResolvedValue(
				videoInfoFactory.build({
					id: currentVideoId(),
					title: 'Stream',
					isLive: true,
					type: 'livestream',
				}),
			)

			const { counts } = await loaded(null, { parts: ['counts'] })

			expect(counts).toMatchObject({ liveViewers: 42, liveTitle: 'Renamed' })
		})

		it('asks `/next` only once the video document is in, whose own response feeds it', async () => {
			const document = await documents.getVideoDocument(currentVideoId())
			const slowDocument = deferred<typeof document>()

			spyOn(documents, 'getVideoDocument').mockReturnValue(slowDocument.promise)

			const pendingDocument = loaded(null, { parts: ['video'] })

			await new Promise((done) => {
				setTimeout(done, 10)
			})

			const next = spyOn(watchNext, 'getWatchNext')
			const askedBefore = next.mock.calls.length

			slowDocument.resolve(document)
			await pendingDocument

			expect({ askedBefore, askedAfter: next.mock.calls.length }).toEqual({
				askedBefore: 0,
				askedAfter: 1,
			})
		})

		it('passes the requested protocol to the resolver', async () => {
			await loaded(null, { parts: ['playback'], protocol: 'sabr' })

			expect(resolve.resolvePlayback).toHaveBeenCalledWith(currentVideoId(), 'sabr')
		})
	})

	describe('the gate', () => {
		it('hands out the ticket it is given', async () => {
			const { ticket } = await loaded(null, { gate: { ticket: 'signed', refused: {} } })

			expect(ticket).toBe('signed')
		})

		it('nulls a refused part with its error and never loads it', async () => {
			const refusal = {
				code: 'TICKET_REQUIRED',
				message: 'A playback ticket is required',
			} as const

			const document = await loaded(null, {
				parts: ['playback', 'segments'],
				gate: { ticket: null, refused: { playback: refusal } },
			})

			expect(document).toMatchObject({
				playback: null,
				segments: [segment],
				errors: { playback: refusal },
			})
			expect(resolve.resolvePlayback).not.toHaveBeenCalled()
		})
	})
})

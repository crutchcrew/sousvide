import { describe, expect, it } from 'bun:test'

import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { documentPlayerFactory, recommendedVideoFactory } from '#tests/factories/video-document'
import { createTestDb } from '#tests/setup/db'

import { clearAislistCache } from './aislist'
import { cached } from './cache'
import { fetchVideoDocument, getVideoDocument, parseVideoDocument } from './video-document'

function refusedPlayer(status: string, reason?: string) {
	return documentPlayerFactory.build({
		playabilityStatus: { status, ...(reason !== undefined && { reason }) },
		streamingData: { adaptiveFormats: [] },
	})
}

describe('VideoDocument', () => {
	it('ports regular extraction: metadata, allowed regions, keywords, captions and split media identity', () => {
		const doc = parseVideoDocument(
			documentPlayerFactory.build(),
			{
				frameworkUpdates: {
					entityBatchUpdate: {
						mutations: [{ payload: { likeCountEntity: { likeCountIfIndifferentNumber: '42' } } }],
					},
				},
			},
			null,
		)

		expect(doc).toMatchObject({
			title: 'Transformers',
			views: 1234,
			likeCount: 42,
			lengthSeconds: 60,
			publishDate: '2026-01-01',
			allowedRegions: ['US', 'GB'],
			keywords: ['science'],
			genre: 'Education',
			isFamilyFriendly: true,
			captionTracks: [{ name: 'English', languageCode: 'en' }],
			adaptiveFormats: [
				{ host: 'rr1.googlevideo.com', itag: 137, id: 'abc', sig: 'xyz', expire: 2_000_000_000 },
			],
		})
	})
	it('ports scheduled live extraction with zero length and premiere time', () => {
		const player = documentPlayerFactory.build({
			videoDetails: { isUpcoming: true, isLiveContent: true, lengthSeconds: '0' },
			playabilityStatus: {
				status: 'LIVE_STREAM_OFFLINE',
				liveStreamability: {
					liveStreamabilityRenderer: {
						offlineSlate: { liveStreamOfflineSlateRenderer: { scheduledStartTime: '1900000000' } },
					},
				},
			},
		})

		expect(parseVideoDocument(player, {}, null)).toMatchObject({
			isUpcoming: true,
			lengthSeconds: 0,
			premiereTimestamp: 1_900_000_000,
		})
	})
	it('starts all requests together and limits the optional progressive client to 800ms', async () => {
		const calls: string[] = []

		async function request(path: string, client: string) {
			calls.push(`${path}:${client}`)

			await Promise.resolve()

			return client === 'ANDROID'
				? new Promise<never>(() => {
						/* Simulate a stalled optional client. */
					})
				: Promise.resolve(
						path === '/player' ? { player: documentPlayerFactory.build() } : { next: {} },
					)
		}

		const pending = fetchVideoDocument('wjZofJX0v4M', request, {
			loadInfo: async () => {
				const info = await Promise.resolve(null)

				return info
			},
			progressiveTimeoutMs: 10,
		})

		const document = await pending
		expect({ calls, formats: document.formatStreams }).toEqual({
			calls: ['/player:VISIONOS', '/next:WEB', '/player:ANDROID'],
			formats: [],
		})
	})
	describe('without direct formats', () => {
		const android = documentPlayerFactory.build({
			streamingData: {
				adaptiveFormats: [],
				formats: [
					{
						itag: 18,
						mimeType: 'video/mp4',
						url: 'https://rr1.googlevideo.com/videoplayback?itag=18&id=abc&sig=xyz&expire=2000000000',
					},
				],
			},
		})

		it.each([
			['a DRM response that lists URL formats', { drmParams: 'drm' }, 'drm'],
			[
				'a response with licence infos',
				{ licenseInfos: [{ url: 'https://license.example' }] },
				'drm',
			],
			[
				'a SABR-only response whose formats lack a url',
				{ adaptiveFormats: [{ itag: 137, mimeType: 'video/mp4' }] },
				'ok',
			],
			['a response with no adaptive formats', { adaptiveFormats: [] }, 'ok'],
		])('returns empty formats and playability for %s', (_name, streamingData, status) => {
			expect(
				parseVideoDocument(documentPlayerFactory.build({ streamingData }), {}, android),
			).toMatchObject({
				adaptiveFormats: [],
				formatStreams: [],
				playability: { status },
			})
		})

		it('keeps the ANDROID itag 18 as progressive for a SABR-only response, and drops it for DRM', () => {
			const sabrOnly = parseVideoDocument(
				documentPlayerFactory.build({ streamingData: { adaptiveFormats: [] } }),
				{},
				android,
			)

			const drm = parseVideoDocument(
				documentPlayerFactory.build({ streamingData: { drmParams: 'drm' } }),
				{},
				android,
			)

			expect({ sabrOnly: sabrOnly.progressive, drm: drm.progressive }).toMatchObject({
				sabrOnly: { itag: 18 },
				drm: null,
			})
		})
	})
	describe('playability', () => {
		it('reads an OK response with direct formats', () => {
			expect(parseVideoDocument(documentPlayerFactory.build(), {}, null)).toMatchObject({
				playability: { status: 'ok', reason: null },
				adaptiveFormats: [{ itag: 137 }],
			})
		})

		it('reads an upcoming response as ok, with its reason', () => {
			const player = documentPlayerFactory.build({
				videoDetails: { isUpcoming: true },
				playabilityStatus: { status: 'LIVE_STREAM_OFFLINE', reason: 'Premieres soon' },
			})

			expect(parseVideoDocument(player, {}, null).playability).toEqual({
				status: 'ok',
				reason: 'Premieres soon',
			})
		})

		it.each([
			['LOGIN_REQUIRED', 'Sign in to confirm your age', 'age_restricted'],
			['AGE_CHECK_REQUIRED', 'Confirm', 'age_restricted'],
			['AGE_VERIFICATION_REQUIRED', undefined, 'age_restricted'],
			['CONTENT_CHECK_REQUIRED', 'This video may be inappropriate', 'age_restricted'],
			['LOGIN_REQUIRED', "Sign in to confirm you're not a bot", 'login_required'],
			['UNPLAYABLE', 'Join this channel to get access to members-only content', 'members_only'],
			['UNPLAYABLE', 'This video is available to members only', 'members_only'],
			['UNPLAYABLE', 'The uploader has not made this video available in your country', 'region'],
			['UNPLAYABLE', 'This video is not available', 'unplayable'],
			['UNPLAYABLE', 'This live stream recording is not available.', 'unplayable'],
			['UNPLAYABLE', 'This video is private', 'unplayable'],
			['UNPLAYABLE', 'This video is unavailable', 'unplayable'],
			['UNPLAYABLE', undefined, 'unplayable'],
			['SOMETHING_NEW', 'Whatever', 'unplayable'],
		])('maps %s "%s" to %s with empty formats and the raw reason', (status, reason, mapped) => {
			const player = refusedPlayer(status, reason)

			expect(parseVideoDocument(player, {}, documentPlayerFactory.build())).toMatchObject({
				title: 'Transformers',
				adaptiveFormats: [],
				formatStreams: [],
				hlsManifestUrl: '',
				playability: { status: mapped, reason: reason ?? null },
			})
		})

		it('reads the reason from the error screen when the status has none', () => {
			const player = documentPlayerFactory.build({
				playabilityStatus: {
					status: 'UNPLAYABLE',
					errorScreen: {
						playerErrorMessageRenderer: { reason: { simpleText: 'Not in your region' } },
					},
				},
			})

			expect(parseVideoDocument(player, {}, null).playability).toEqual({
				status: 'region',
				reason: 'Not in your region',
			})
		})

		it('recognizes the members-only offer on the error screen', () => {
			const player = documentPlayerFactory.build({
				playabilityStatus: {
					status: 'UNPLAYABLE',
					reason: 'This video is unavailable',
					errorScreen: { playerLegacyDesktopYpcOfferRenderer: { offerId: 'sponsors_only_video' } },
				},
			})

			expect(parseVideoDocument(player, {}, null).playability.status).toBe('members_only')
		})

		it('recognizes the legacy age gate whatever the status', () => {
			const player = documentPlayerFactory.build({
				playabilityStatus: { status: 'UNPLAYABLE', desktopLegacyAgeGateReason: 1 },
			})

			expect(parseVideoDocument(player, {}, null).playability.status).toBe('age_restricted')
		})

		it('throws 404 for an ERROR response, with the reason', () => {
			const player = refusedPlayer('ERROR', 'Video unavailable')

			expect(() => parseVideoDocument(player, {}, null)).toThrow(
				expect.objectContaining({ status: 404, message: 'Video unavailable' }),
			)
		})

		it('throws 500 for a response without a status', () => {
			expect(() => parseVideoDocument({}, {}, null)).toThrow(
				expect.objectContaining({ status: 500 }),
			)
		})
	})

	describe('getVideoDocument', () => {
		it('leaves recommended videos from AiSList channels out and keeps the cached document whole', async () => {
			const { db } = createTestDb()
			const [kept, listed] = recommendedVideoFactory.buildList(2)
			const base = parseVideoDocument(documentPlayerFactory.build(), {}, null)
			const document = { ...base, videoId: 'aislistdoc1', recommended: [kept, listed] }

			await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.authorId })
			clearAislistCache()
			await cached('video:document:aislistdoc1', 60_000, async () => {
				await Promise.resolve()

				return document
			})
			const served = await getVideoDocument('aislistdoc1', db)

			expect(served.recommended).toEqual([kept])
			expect(document.recommended).toEqual([kept, listed])
		})

		it('keeps recommended videos from AiSList channels when the caller opts out of hiding them', async () => {
			const { db } = createTestDb()
			const [kept, listed] = recommendedVideoFactory.buildList(2)
			const base = parseVideoDocument(documentPlayerFactory.build(), {}, null)
			const document = { ...base, videoId: 'aislistdoc2', recommended: [kept, listed] }

			await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.authorId })
			clearAislistCache()
			await cached('video:document:aislistdoc2', 60_000, async () => {
				await Promise.resolve()

				return document
			})
			const served = await getVideoDocument('aislistdoc2', db, { hideAiChannels: false })

			expect(served.recommended).toEqual([kept, listed])
		})
	})
})

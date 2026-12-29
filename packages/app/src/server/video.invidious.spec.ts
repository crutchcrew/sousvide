import { describe, expect, it } from 'bun:test'

import { documentPlayerFactory } from '#tests/factories/video-document'

import { assertContract } from './invidious/contracts/assert'
import { videoContract } from './invidious/contracts/video'
import { parseVideoDocument } from './video-document'
import { invidiousVideo } from './video.invidious'

describe('Invidious video contract', () => {
	it('serializes the complete VOD contract with signed media and snake-case captions', () => {
		const doc = parseVideoDocument(documentPlayerFactory.build(), {}, null)
		const value = invidiousVideo(doc, { origin: 'https://video.example', now: 1_800_000_000 })
		assertContract(videoContract, value)
		expect(value).toMatchObject({
			videoId: 'wjZofJX0v4M',
			type: 'video',
			publishedText: '1 year ago',
			dislikeCount: 0,
			rating: 0,
			captions: [
				{
					label: 'English',
					language_code: 'en',
					url: '/api/v1/captions/wjZofJX0v4M?label=English',
				},
			],
			adaptiveFormats: [
				{
					itag: '137',
					bitrate: '2000000',
					clen: '-1',
					lmt: '1800000000000000',
					projectionType: 'RECTANGULAR',
					size: '1920x1080',
					resolution: '1080p',
					container: 'mp4',
					encoding: 'h264',
				},
			],
			formatStreams: [],
		})
		expect(value).not.toHaveProperty('hlsUrl')
		expect(value.adaptiveFormats[0]).not.toHaveProperty('init')
	})

	it('says a premiere that has not started was published 0 seconds ago, not a negative time', () => {
		const doc = {
			...parseVideoDocument(documentPlayerFactory.build(), {}, null),
			isUpcoming: true,
			premiereTimestamp: 1_800_086_400,
		}

		expect(
			invidiousVideo(doc, { origin: 'https://video.example', now: 1_800_000_000 }),
		).toMatchObject({ published: 1_800_086_400, publishedText: '0 seconds ago' })
	})

	it('keeps audio fields integral and omits video-only fields; includes HLS only for live', () => {
		const player = documentPlayerFactory.build()
		player.videoDetails = { ...player.videoDetails, isLive: true }
		player.streamingData = {
			...player.streamingData,
			hlsManifestUrl:
				'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1800020000/index.m3u8',
		}
		player.streamingData.adaptiveFormats = [
			{
				itag: 140,
				mimeType: 'audio/mp4',
				url: 'https://rr1.googlevideo.com/videoplayback?itag=140&id=x&sig=y&expire=2000000000',
				audioSampleRate: '44100',
				audioChannels: 2,
				initRange: { start: '0', end: '99' },
			},
		]

		const value = invidiousVideo(parseVideoDocument(player, {}, null), {
			origin: 'https://video.example',
			now: 1_800_000_000,
		})

		assertContract(videoContract, value)
		expect(value.adaptiveFormats[0]).toMatchObject({
			audioSampleRate: 44_100,
			audioChannels: 2,
			init: '0-99',
			container: 'm4a',
			encoding: 'aac',
		})
		expect(value.adaptiveFormats[0]).not.toHaveProperty('qualityLabel')
		expect(value.type).toBe('livestream')
		expect(value.hlsUrl).toContain('/api/manifest/hls_variant/')
	})
	it.each([
		['a DRM video', { drmParams: 'drm' }],
		['a SABR-only video', { adaptiveFormats: [] }],
	])('rejects %s with a 500 UPSTREAM error', (_name, streamingData) => {
		const doc = parseVideoDocument(documentPlayerFactory.build({ streamingData }), {}, null)

		expect(() =>
			invidiousVideo(doc, { origin: 'https://video.example', now: 1_800_000_000 }),
		).toThrow(expect.objectContaining({ status: 500, code: 'UPSTREAM' }))
	})
	it('rejects an unplayable video with a 500 UPSTREAM error, upcoming or not', () => {
		const player = documentPlayerFactory.build({
			videoDetails: { isUpcoming: true },
			playabilityStatus: { status: 'UNPLAYABLE', reason: 'Blocked' },
		})

		expect(() =>
			invidiousVideo(parseVideoDocument(player, {}, null), {
				origin: 'https://video.example',
				now: 1_800_000_000,
			}),
		).toThrow(expect.objectContaining({ status: 500, code: 'UPSTREAM' }))
	})
})

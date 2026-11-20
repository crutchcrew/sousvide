import { describe, expect, it } from 'bun:test'

import {
	auxUrl,
	dashManifestUrl,
	verifyAuxUrl,
	verifyDashManifest,
	verifyVideoplayback,
	videoplaybackUrl,
} from './media-urls'
import { videoThumbnails } from './urls'

const now = 1_800_000_000

const videoId = 'wjZofJX0v4M'

const upstreamUrl = `https://rr1---sn-test.googlevideo.com/videoplayback?expire=${now + 21_612}&itag=137&id=abc&sig=xyz&foo=bar`

describe('Invidious media URLs', () => {
	it('clamps upstream expiry and preserves parameters and ignores client decoration', () => {
		const url = new URL(
			videoplaybackUrl('https://video.example', { upstreamUrl, videoId, userId: 'alice', now }),
		)

		url.searchParams.set('local', 'true')
		expect({
			expiry: url.searchParams.get('sve'),
			verified: verifyVideoplayback(url, now),
			leaksHost: /https:\/\/(?<host>.+)googlevideo.com\//u.test(url.href),
		}).toEqual({
			expiry: String(now + 21_600),
			verified: { upstream: new URL(upstreamUrl), videoId, userId: 'alice' },
			leaksHost: false,
		})
	})
	it('rejects modified identity, media, expiry and malformed hosts', () => {
		const original = videoplaybackUrl('https://video.example', { upstreamUrl, videoId, now })

		for (const [key, value] of [
			['itag', '140'],
			['svv', 'bHIhgxav9LY'],
			['id', 'other'],
			['host', 'evil.example'],
			['sve', 'NaN'],
		]) {
			const url = new URL(original)
			url.searchParams.set(key, value)
			expect(verifyVideoplayback(url, now)).toBeNull()
		}

		expect(verifyVideoplayback(new URL(original), now + 21_600)).toBeNull()
	})
	it('signs query-free DASH paths and cacheable auxiliary URLs', () => {
		const url = new URL(dashManifestUrl('https://video.example', videoId, now + 60))
		const parts = url.pathname.split('/')
		const expiry = Number(parts.at(-2))
		const imageUrl = auxUrl('https://video.example', `/vi/${videoId}/default.jpg`, now)
		const image = new URL(imageUrl)
		expect({
			dash: verifyDashManifest(videoId, expiry, parts.at(-1) ?? '', now),
			query: url.search,
			image: verifyAuxUrl(image, now),
			count: videoThumbnails('https://video.example', videoId, now).length,
		}).toEqual({ dash: true, query: '', image: true, count: 9 })
		image.pathname = `/vi/${videoId}/other.jpg`
		expect(verifyAuxUrl(image, now)).toBe(false)
	})
})

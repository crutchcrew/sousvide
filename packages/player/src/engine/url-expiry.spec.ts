import { describe, expect, it } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { playbackExpiry, urlExpiry } from './url-expiry'

describe('stream URL expiry', () => {
	it.each([
		'https://example.googlevideo.com/videoplayback?foo=bar&expire=1700000000',
		'https://example.googlevideo.com/api/manifest/dash/expire/1700000000/id/video/',
		'/api/manifest/dash/expire/1700000000/id/video/',
	])('reads the expiry in %s', (url) => {
		expect(urlExpiry(url)).toBe(1_700_000_000)
	})

	it.each([
		'https://example.googlevideo.com/videoplayback',
		'https://example.googlevideo.com/videoplayback?expire=soon',
		'https://example.googlevideo.com/videoplayback?expire=1700000000.5',
		'https://example.googlevideo.com/videoplayback?expire=9007199254740992',
		'http://[',
	])('returns null for a missing or invalid expiry in %s', (url) => {
		expect(urlExpiry(url)).toBeNull()
	})

	it('reads the expiry of a manifest URL', () => {
		const playback = playbackFactory.build({
			manifest: { kind: 'url', url: '/manifest?expire=1700000000', format: 'dash' },
		})

		expect(playbackExpiry(playback)).toBe(1_700_000_000)
	})

	it('reads the expiry of a SABR streaming URL', () => {
		const playback = playbackFactory.build({
			mode: 'sabr',
			protocol: 'sabr',
			sabr: {
				streamingUrl: 'https://example.googlevideo.com/videoplayback?expire=1700000000',
				ustreamerConfig: '',
				formats: [],
				clientInfo: { osName: '', osVersion: '', clientName: 1, clientVersion: '1' },
			},
		})

		expect(playbackExpiry(playback)).toBe(1_700_000_000)
	})

	it('uses the earliest valid expiry in the inline MPD', () => {
		const playback = playbackFactory.build({
			manifest: {
				kind: 'mpd',
				mpd: `<MPD>
					<BaseURL>https://example.googlevideo.com/videoplayback?id=1&amp;expire=1700000300</BaseURL>
					<BaseURL>https://example.googlevideo.com/videoplayback?id=2&amp;expire=1700000000&amp;x=1</BaseURL>
					<BaseURL>https://example.googlevideo.com/videoplayback?id=3&amp;expire=1600000000invalid</BaseURL>
				</MPD>`,
			},
		})

		expect(playbackExpiry(playback)).toBe(1_700_000_000)
	})

	it('returns null for an MPD without a signed expiry', () => {
		expect(playbackExpiry(playbackFactory.build())).toBeNull()
	})
})

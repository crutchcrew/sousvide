import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { AirplayClaims } from '#/server/auth/airplay-urls'

import { HlsRewriteError, rewritePlaylist, segmentName, type RewriteOptions } from './hls-rewrite'

const VIDEO_ID = 'DLOQOUWmRpI'

const EXP = 1_791_671_074

const SIGNATURE = 's'.repeat(43)

const MANIFEST = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1791671074'

const MEDIA = 'https://rr4---sn-xxxx.googlevideo.com/videoplayback/id/video/expire/1791671074'

function options(kind: 'master' | 'media'): RewriteOptions {
	return {
		videoId: VIDEO_ID,
		exp: EXP,
		playlistUrl: new URL(
			kind === 'master'
				? 'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1791671074'
				: `${MANIFEST}/index.m3u8`,
		),
		kind,
		sign: () => SIGNATURE,
	}
}

function receiver(name: string, upstream: string): string {
	return `/player/${VIDEO_ID}/airplay/${EXP}/${SIGNATURE}/${name}?u=${encodeURIComponent(upstream)}`
}

describe('HLS rewrite', () => {
	beforeEach(() => {
		spyOn(Date, 'now').mockReturnValue((EXP - 3600) * 1000)
	})

	afterEach(() => {
		spyOn(Date, 'now').mockRestore()
	})

	describe('rewritePlaylist masters', () => {
		it('rewrites every master rendition and variant while preserving attributes and order', () => {
			const audio = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",URI="${MANIFEST}/audio/0",YT-EXT-AUDIO-CONTENT-ID="original"`
			const alternate = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="French",URI="${MANIFEST}/audio/1"`

			const variant =
				'#EXT-X-STREAM-INF:BANDWIDTH=123456,CODECS="avc1.640028,mp4a.40.2",AUDIO="aac",YT-EXT-ITAG="137"'

			const fixture = [
				'#EXTM3U',
				'#EXT-X-INDEPENDENT-SEGMENTS',
				'',
				audio,
				alternate,
				variant,
				`${MANIFEST}/video/137`,
				'',
			].join('\n')

			const sign = mock((_claims: AirplayClaims) => SIGNATURE)

			expect(rewritePlaylist(fixture, { ...options('master'), sign })).toBe(
				[
					'#EXTM3U',
					'#EXT-X-INDEPENDENT-SEGMENTS',
					'',
					audio.replace(`${MANIFEST}/audio/0`, receiver('media.m3u8', `${MANIFEST}/audio/0`)),
					alternate.replace(`${MANIFEST}/audio/1`, receiver('media.m3u8', `${MANIFEST}/audio/1`)),
					variant,
					receiver('media.m3u8', `${MANIFEST}/video/137`),
					'',
				].join('\n'),
			)
			expect(sign.mock.calls.map(([claims]) => claims)).toEqual(
				[`${MANIFEST}/audio/0`, `${MANIFEST}/audio/1`, `${MANIFEST}/video/137`].map((upstream) => ({
					videoId: VIDEO_ID,
					exp: EXP,
					name: 'media.m3u8',
					upstream,
				})),
			)
		})

		it('drops VP9 tags and URI lines and keeps supported and unspecified codecs in order', () => {
			const fixture = [
				'#EXTM3U',
				'#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="vp09.00.51.08,mp4a.40.2"',
				`${MANIFEST}/vp9`,
				'#EXT-X-STREAM-INF:BANDWIDTH=2,CODECS="avc1.640028, mp4a.40.2"',
				`${MANIFEST}/avc`,
				'#EXT-X-STREAM-INF:BANDWIDTH=3',
				`${MANIFEST}/unknown`,
				'',
			].join('\n')

			expect(rewritePlaylist(fixture, options('master'))).toBe(
				[
					'#EXTM3U',
					'#EXT-X-STREAM-INF:BANDWIDTH=2,CODECS="avc1.640028, mp4a.40.2"',
					receiver('media.m3u8', `${MANIFEST}/avc`),
					'#EXT-X-STREAM-INF:BANDWIDTH=3',
					receiver('media.m3u8', `${MANIFEST}/unknown`),
					'',
				].join('\n'),
			)
		})

		it('filters I-frame variants and rewrites supported I-frame URI attributes', () => {
			const supported = `#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,CODECS="hvc1.1.6.L120",URI="${MANIFEST}/hevc"`
			const unsupported = `#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=2,CODECS="vp09.00.51.08",URI="${MANIFEST}/vp9"`
			const fixture = ['#EXTM3U', unsupported, supported].join('\n')

			expect(rewritePlaylist(fixture, options('master'))).toBe(
				[
					'#EXTM3U',
					supported.replace(`${MANIFEST}/hevc`, receiver('media.m3u8', `${MANIFEST}/hevc`)),
				].join('\n'),
			)
		})
	})

	describe('rewritePlaylist master codecs', () => {
		it.each([
			'avc1.640028',
			'avc3.640028',
			'hvc1.1.6.L120',
			'hev1.1.6.L120',
			'dvh1.05.06',
			'dvhe.05.06',
			'mp4a.40.2',
			'ac-3',
			'ec-3',
		])('keeps the Apple codec %s', (codec) => {
			const tag = `#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="${codec}"`
			expect(rewritePlaylist(`${tag}\n${MANIFEST}/video`, options('master'))).toBe(
				`${tag}\n${receiver('media.m3u8', `${MANIFEST}/video`)}`,
			)
		})

		it.each([
			'#EXTM3U\n',
			`#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="${MANIFEST}/audio"`,
			`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="vp09.00.51.08"\n${MANIFEST}/vp9`,
			`#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,CODECS="vp09.00.51.08",URI="${MANIFEST}/vp9"`,
			`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="avc1.640028,opus"\n${MANIFEST}/mixed`,
		])('rejects a master with no supported variants', (fixture) => {
			expect(() => rewritePlaylist(fixture, options('master'))).toThrow(HlsRewriteError)
		})
	})

	describe('rewritePlaylist media', () => {
		it('rewrites VOD segments and initialization maps, preserving every other line', () => {
			const fixture = [
				'#EXTM3U',
				'#EXT-X-VERSION:3',
				'#EXT-X-PLAYLIST-TYPE:VOD',
				'#EXT-X-TARGETDURATION:6',
				`#EXT-X-MAP:URI="${MEDIA}/file/init.mp4",BYTERANGE="100@0"`,
				'#EXTINF:5.9059,',
				`${MEDIA}/file/seg.ts`,
				'#EXT-X-ENDLIST',
				'',
			].join('\n')

			expect(rewritePlaylist(fixture, options('media'))).toBe(
				[
					'#EXTM3U',
					'#EXT-X-VERSION:3',
					'#EXT-X-PLAYLIST-TYPE:VOD',
					'#EXT-X-TARGETDURATION:6',
					`#EXT-X-MAP:URI="${receiver('seg.mp4', `${MEDIA}/file/init.mp4`)}",BYTERANGE="100@0"`,
					'#EXTINF:5.9059,',
					receiver('seg.ts', `${MEDIA}/file/seg.ts`),
					'#EXT-X-ENDLIST',
					'',
				].join('\n'),
			)
		})

		it('preserves live sequence numbers and program dates without adding an end tag', () => {
			const metadata = [
				'#EXTM3U',
				'#EXT-X-VERSION:3',
				'#EXT-X-MEDIA-SEQUENCE:42',
				'#EXT-X-DISCONTINUITY-SEQUENCE:7',
				'#EXT-X-PROGRAM-DATE-TIME:2026-10-10T12:00:00Z',
				'#EXT-X-DISCONTINUITY',
				'#EXTINF:5.9059,',
			]

			const fixture = [...metadata, `${MEDIA}/sq/42/file/seg.ts`, ''].join('\n')

			expect(rewritePlaylist(fixture, options('media'))).toBe(
				[...metadata, receiver('seg.ts', `${MEDIA}/sq/42/file/seg.ts`), ''].join('\n'),
			)
		})

		it('resolves relative segment URIs against the upstream playlist URL', () => {
			const settings = { ...options('media'), playlistUrl: new URL(`${MEDIA}/index.m3u8`) }
			expect(rewritePlaylist('#EXTM3U\nseg/0.ts\n', settings)).toBe(
				`#EXTM3U\n${receiver('seg.ts', `${MEDIA}/seg/0.ts`)}\n`,
			)
		})

		it('resolves relative master URI attributes and variant lines', () => {
			const fixture =
				'#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo'

			const settings = { ...options('master'), playlistUrl: new URL(`${MANIFEST}/index.m3u8`) }
			expect(rewritePlaylist(fixture, settings)).toBe(
				`#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="${receiver('media.m3u8', `${MANIFEST}/audio`)}"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${receiver('media.m3u8', `${MANIFEST}/video`)}`,
			)
		})

		it.each(['EXT-X-KEY', 'EXT-X-SESSION-KEY', 'EXT-X-PART', 'EXT-X-PRELOAD-HINT'])(
			'rewrites generic %s URI attributes',
			(tag) => {
				const fixture = `#${tag}:URI="${MEDIA}/file/data",YT-EXT-TEST="unchanged"`
				expect(rewritePlaylist(fixture, options('media'))).toBe(
					`#${tag}:URI="${receiver('seg.bin', `${MEDIA}/file/data`)}",YT-EXT-TEST="unchanged"`,
				)
			},
		)

		it('rewrites rendition reports as media playlists', () => {
			const fixture = `#EXT-X-RENDITION-REPORT:URI="${MANIFEST}/other",LAST-MSN=42`
			expect(rewritePlaylist(fixture, options('media'))).toBe(
				`#EXT-X-RENDITION-REPORT:URI="${receiver('media.m3u8', `${MANIFEST}/other`)}",LAST-MSN=42`,
			)
		})
	})

	describe('rewritePlaylist disallowed URIs', () => {
		it.each([
			'https://evil.example/videoplayback',
			'http://rr4---sn-xxxx.googlevideo.com/videoplayback/file/seg.ts',
			'https://rr4---sn-xxxx.googlevideo.com:8443/videoplayback/file/seg.ts',
			`${MANIFEST}/file/seg.ts`,
			'https://www.youtube.com/api/timedtext',
			'https://googlevideo.com.evil.example/videoplayback',
			'https://[invalid',
		])('rejects a disallowed or invalid media URI %s', (uri) => {
			expect(() => rewritePlaylist(`#EXTM3U\n${uri}`, options('media'))).toThrow(HlsRewriteError)
			expect(() => rewritePlaylist(`#EXT-X-MAP:URI="${uri}"`, options('media'))).toThrow(
				HlsRewriteError,
			)
		})

		it('rejects disallowed master URI attributes even when a supported variant remains', () => {
			const fixture = `#EXTM3U\n#EXT-X-MEDIA:URI="https://evil.example/audio"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${MANIFEST}/avc`
			expect(() => rewritePlaylist(fixture, options('master'))).toThrow(HlsRewriteError)
		})
	})

	describe('segmentName', () => {
		it.each([
			['/file/seg.ts', 'seg.ts'],
			['/x/init.mp4', 'seg.mp4'],
			['/x/a.m4s', 'seg.m4s'],
			['/x/a', 'seg.bin'],
			['/x/a.webm', 'seg.bin'],
			['/x.ts/a', 'seg.bin'],
		] as const)('maps %s to %s', (pathname, name) => {
			expect(segmentName(pathname)).toBe(name)
		})
	})

	it('HlsRewriteError identifies rewrite failures by name', () => {
		expect(new HlsRewriteError('disallowed').name).toBe('HlsRewriteError')
	})
})

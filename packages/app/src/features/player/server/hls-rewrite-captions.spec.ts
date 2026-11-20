import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { rewritePlaylist, type RewriteOptions } from './hls-rewrite'

const VIDEO_ID = 'DLOQOUWmRpI'

const EXP = 1_791_671_074

const SIGNATURE = 's'.repeat(43)

const MANIFEST = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1791671074'

const TIMEDTEXT = 'https://manifest.googlevideo.com/api/manifest/hls_timedtext_playlist'

const OPTIONS: RewriteOptions = {
	videoId: VIDEO_ID,
	exp: EXP,
	playlistUrl: new URL(
		'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1791671074',
	),
	kind: 'master',
	sign: () => SIGNATURE,
}

function receiver(upstream: string): string {
	return `/player/${VIDEO_ID}/airplay/${EXP}/${SIGNATURE}/media.m3u8?u=${encodeURIComponent(upstream)}`
}

const audio = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",URI="${MANIFEST}/audio/0"`

const instream = '#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",INSTREAM-ID="CC1"'

const stream = '#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="aac",CLOSED-CAPTIONS="cc"'

describe('HLS rewrite captions', () => {
	beforeEach(() => {
		spyOn(Date, 'now').mockReturnValue((EXP - 3600) * 1000)
	})

	afterEach(() => {
		spyOn(Date, 'now').mockRestore()
	})

	it('drops subtitle renditions and the SUBTITLES group, keeping audio and the variant', () => {
		const fixture = [
			'#EXTM3U',
			audio,
			`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="vtt",LANGUAGE="en",URI="${TIMEDTEXT}/en"`,
			`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="vtt",LANGUAGE="fr",URI="${TIMEDTEXT}/fr"`,
			`${stream},SUBTITLES="vtt"`,
			`${MANIFEST}/video/137`,
		].join('\n')

		expect(rewritePlaylist(fixture, OPTIONS)).toBe(
			[
				'#EXTM3U',
				audio.replace(`${MANIFEST}/audio/0`, receiver(`${MANIFEST}/audio/0`)),
				stream,
				receiver(`${MANIFEST}/video/137`),
			].join('\n'),
		)
	})

	it('drops closed-caption renditions that carry a URI and keeps in-stream ones', () => {
		const fixture = [
			'#EXTM3U',
			instream,
			`#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc2",URI="${TIMEDTEXT}/cc"`,
			stream,
			`${MANIFEST}/video/137`,
		].join('\n')

		expect(rewritePlaylist(fixture, OPTIONS)).toBe(
			['#EXTM3U', instream, stream, receiver(`${MANIFEST}/video/137`)].join('\n'),
		)
	})
})

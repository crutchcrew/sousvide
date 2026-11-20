import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { rewritePlaylist, type RewriteOptions } from './hls-rewrite'

const VIDEO_ID = 'DLOQOUWmRpI'

const EXP = 1_791_671_074

const MANIFEST = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1791671074'

const OPTIONS: RewriteOptions = {
	videoId: VIDEO_ID,
	exp: EXP,
	playlistUrl: new URL(
		'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1791671074',
	),
	kind: 'master',
	sign: () => 's'.repeat(43),
}

function receiver(name: string, upstream: string): string {
	return `/player/${VIDEO_ID}/airplay/${EXP}/${'s'.repeat(43)}/${name}?u=${encodeURIComponent(upstream)}`
}

function master(variants: [string, string][]): string {
	return [
		'#EXTM3U',
		...variants.flatMap(([attributes, name]) => [
			`#EXT-X-STREAM-INF:${attributes}`,
			`${MANIFEST}/${name}`,
		]),
		'',
	].join('\n')
}

function names(output: string): string[] {
	return output
		.split('\n')
		.filter((line) => line.startsWith('/player/'))
		.map((line) => new URL(line, 'https://x.test').searchParams.get('u')?.split('/').pop() ?? '')
}

describe('HLS rewrite start variant', () => {
	beforeEach(() => {
		spyOn(Date, 'now').mockReturnValue((EXP - 3600) * 1000)
	})

	afterEach(() => {
		spyOn(Date, 'now').mockRestore()
	})

	describe('rewritePlaylist master start variant', () => {
		const measured: [string, string][] = [
			['BANDWIDTH=507418,RESOLUTION=426x240,CODECS="avc1.4D4015,mp4a.40.5"', 'v240he'],
			['BANDWIDTH=591418,RESOLUTION=426x240,CODECS="avc1.4D4015,mp4a.40.2"', 'v240'],
			['BANDWIDTH=962461,RESOLUTION=640x360,CODECS="avc1.4D401E,mp4a.40.2"', 'v360'],
			['BANDWIDTH=1282517,RESOLUTION=854x480,CODECS="avc1.4D401F,mp4a.40.2"', 'v480'],
			['BANDWIDTH=2447970,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2"', 'v720'],
			['BANDWIDTH=269034,RESOLUTION=256x144,CODECS="avc1.42C00B,mp4a.40.5"', 'v144he'],
			['BANDWIDTH=4561186,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"', 'v1080'],
		]

		it('starts on 720p, drops HE-AAC variants and keeps the rest ascending', () => {
			const output = rewritePlaylist(master(measured), OPTIONS)

			expect(names(output)).toEqual(['v720', 'v240', 'v360', 'v480', 'v1080'])
			expect(output).not.toContain('mp4a.40.5')
		})

		it('keeps each tag line followed by its own rewritten URI', () => {
			const lines = rewritePlaylist(master(measured), OPTIONS).split('\n')

			expect(lines.slice(1, 3)).toEqual([
				'#EXT-X-STREAM-INF:BANDWIDTH=2447970,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2"',
				receiver('media.m3u8', `${MANIFEST}/v720`),
			])
			expect(lines.slice(-5, -3)).toEqual([
				'#EXT-X-STREAM-INF:BANDWIDTH=1282517,RESOLUTION=854x480,CODECS="avc1.4D401F,mp4a.40.2"',
				receiver('media.m3u8', `${MANIFEST}/v480`),
			])
		})

		it('keeps every variant when none has AAC-LC audio', () => {
			const output = rewritePlaylist(
				master([
					['BANDWIDTH=300,RESOLUTION=640x360,CODECS="avc1.4D401E,mp4a.40.5"', 'b'],
					['BANDWIDTH=100,RESOLUTION=426x240,CODECS="avc1.4D4015,mp4a.40.5"', 'a'],
				]),
				OPTIONS,
			)

			expect(names(output)).toEqual(['b', 'a'])
		})

		it('starts on the lowest variant when none is 720p or smaller', () => {
			const output = rewritePlaylist(
				master([
					['BANDWIDTH=900,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"', 'hi'],
					['BANDWIDTH=500,RESOLUTION=1280x1080,CODECS="avc1.640028,mp4a.40.2"', 'mid'],
					['BANDWIDTH=700,RESOLUTION=1600x900,CODECS="avc1.640028,mp4a.40.2"', 'upper'],
				]),
				OPTIONS,
			)

			expect(names(output)).toEqual(['mid', 'upper', 'hi'])
		})
	})
})

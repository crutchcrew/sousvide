import { describe, expect, it } from 'bun:test'

import { Misc } from 'youtubei.js'

import { directMpdOptions } from './direct-mpd'

describe('direct-mpd', () => {
	it('filters OTF before a synchronous signed URL transform; web defaults preserve formats', () => {
		const normal = new Misc.Format({
			itag: 137,
			mimeType: 'video/mp4',
			bitrate: 1,
			url: 'https://rr1.googlevideo.com/videoplayback',
		})

		const otf = new Misc.Format({
			itag: 137,
			mimeType: 'video/mp4',
			bitrate: 1,
			type: 'FORMAT_STREAM_TYPE_OTF',
		})

		const compat = directMpdOptions({
			filterOtf: true,
			includeCaptions: false,
			transform: (url) =>
				new URL(`/videoplayback?u=${encodeURIComponent(url.href)}`, 'https://video.example'),
		})

		expect({
			regular: compat.format_filter?.(normal),
			otf: compat.format_filter?.(otf),
			url: compat.url_transformer?.(new URL(normal.url ?? '')).href,
			web: directMpdOptions({}).format_filter,
			captions: compat.manifest_options?.captions_format,
		}).toEqual({
			regular: true,
			otf: false,
			url: 'https://video.example/videoplayback?u=https%3A%2F%2Frr1.googlevideo.com%2Fvideoplayback',
			web: undefined,
			captions: undefined,
		})
	})
})

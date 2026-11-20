import { describe, expect, it } from 'bun:test'

import { signedPlaylistImageUrl } from './search-item.native'

const options = { origin: 'https://video.example', now: 1_900_000_000 }

describe('signedPlaylistImageUrl', () => {
	it.each([
		[
			'a raw i.ytimg.com thumbnail',
			'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg?sqp=x',
			'/vi/aaaaaaaaaaa/hqdefault.jpg',
		],
		[
			'a proxied video thumbnail',
			'/img/aaaaaaaaaaa/mqdefault.jpg',
			'/vi/aaaaaaaaaaa/mqdefault.jpg',
		],
		['a proxied yt3 picture', '/img/usr/art=w320', '/ggpht/art=w320'],
		['a raw yt3 picture', 'https://yt3.ggpht.com/art=w640-rj', '/ggpht/art=w320'],
	])('signs %s', (_name, source, path) => {
		expect(signedPlaylistImageUrl(source, options)).toMatch(
			new RegExp(`^https://video\\.example${path}\\?sve=\\d+&sigh=`, 'u'),
		)
	})

	it.each([
		['null', null],
		['empty', ''],
		['an unknown host', 'https://example.com/a.jpg'],
	])('returns null for %s', (_name, source) => {
		expect(signedPlaylistImageUrl(source, options)).toBeNull()
	})
})

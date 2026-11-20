import { describe, expect, it } from 'bun:test'

import { anonymousDenial } from '../policy'
import { auxUrl, dashManifestUrl, verifyAuxUrl } from './media-urls'

describe('media-policy', () => {
	it('lets signed media reach verification in private mode, while bare DASH remains protected', () => {
		const now = Math.floor(Date.now() / 1000)

		const paths = [
			dashManifestUrl('https://video.example', 'wjZofJX0v4M', now + 60),
			auxUrl('https://video.example', '/vi/wjZofJX0v4M/default.jpg'),
			'https://video.example/videoplayback?svs=bad',
			'https://video.example/api/manifest/hls_variant/wjZofJX0v4M/123/signature/encoded/index.m3u8',
		]

		for (const path of paths) {
			const url = new URL(path)
			expect(
				anonymousDenial({
					request: new Request(url),
					url,
					user: null,
					publicMode: false,
					invidiousApi: true,
				}),
			).toBeNull()
		}

		const bare = new URL('https://video.example/api/manifest/dash/id/wjZofJX0v4M')
		expect(
			anonymousDenial({
				request: new Request(bare),
				url: bare,
				user: null,
				publicMode: false,
				invidiousApi: true,
			})?.status,
		).toBe(401)
		const image = new URL(paths[1])
		expect(verifyAuxUrl(image)).toBe(true)
		image.searchParams.set('sigh', 'bad')
		expect(verifyAuxUrl(image)).toBe(false)
	})
})

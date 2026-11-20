import { describe, expect, it } from 'bun:test'

import { documentPlayerFactory } from '#tests/factories/video-document'

import { fetchVideoDocument } from './video-document'

const hls = 'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/2000000000/index.m3u8'

function requester(hlsManifestUrl?: string) {
	const player = documentPlayerFactory.build({
		streamingData: hlsManifestUrl === undefined ? {} : { hlsManifestUrl },
	})

	return async (path: string) => {
		const response = await Promise.resolve(path === '/player' ? { player } : { next: {} })

		return response
	}
}

async function noInfo() {
	const info = await Promise.resolve(null)

	return info
}

function probeAnswering(health: 'ok' | 'unknown') {
	return async () => {
		const answer = await Promise.resolve(health)

		return answer
	}
}

describe('fetchVideoDocument', () => {
	describe('with an hlsManifestUrl', () => {
		it('withholds it with a reason when the probe answers dead', async () => {
			const probed: string[] = []

			async function probe(url: string) {
				probed.push(url)

				const health = await Promise.resolve('dead' as const)

				return health
			}

			const document = await fetchVideoDocument('wjZofJX0v4M', requester(hls), {
				probe,
				loadInfo: noInfo,
			})

			expect({ probed, document }).toMatchObject({
				probed: [hls],
				document: {
					hlsManifestUrl: '',
					playability: {
						status: 'ok',
						reason: 'HLS playlists are not available for this video yet',
					},
				},
			})
		})
		it('keeps it when the probe answers ok', async () => {
			const document = await fetchVideoDocument('wjZofJX0v4M', requester(hls), {
				probe: probeAnswering('ok'),
				loadInfo: noInfo,
			})

			expect(document).toMatchObject({
				hlsManifestUrl: hls,
				playability: { status: 'ok', reason: null },
			})
		})
		it('keeps it when the probe answers unknown', async () => {
			const document = await fetchVideoDocument('wjZofJX0v4M', requester(hls), {
				probe: probeAnswering('unknown'),
				loadInfo: noInfo,
			})

			expect(document).toMatchObject({ hlsManifestUrl: hls, playability: { reason: null } })
		})
	})
	it('does not probe a response without an hlsManifestUrl', async () => {
		let calls = 0

		async function probe() {
			calls += 1

			const health = await Promise.resolve('dead' as const)

			return health
		}

		const document = await fetchVideoDocument('wjZofJX0v4M', requester(), {
			probe,
			loadInfo: noInfo,
		})

		expect({ calls, hlsManifestUrl: document.hlsManifestUrl }).toEqual({
			calls: 0,
			hlsManifestUrl: '',
		})
	})
})

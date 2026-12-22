import { afterEach, beforeEach, describe, expect, it, mock, spyOn, type Mock } from 'bun:test'

import type { ApiResponse, Innertube } from 'youtubei.js'

import { rotationMark } from '#/server/youtube-proxy-rotation'
import { rotateProxy } from '#tests/helpers/proxy-rotation'

import * as innertube from './innertube'
import { seedPool, segmentUrl } from './live-vp9'
import type { PlayerData } from './resolve'

const ITAG = 308

function playerData(address: string): ApiResponse['data'] & PlayerData {
	return {
		streamingData: {
			expiresInSeconds: '21540',
			formats: [],
			adaptiveFormats: [
				{
					itag: ITAG,
					mimeType: 'video/webm; codecs="vp9"',
					width: 2560,
					height: 1440,
					bitrate: 9_000_000,
					url: `https://${address}.googlevideo.com/videoplayback`,
				},
			],
		},
	}
}

function response(address: string): ApiResponse {
	return { success: true, status_code: 200, data: playerData(address) }
}

async function segmentHost(videoId: string): Promise<string | undefined> {
	const url = await segmentUrl(videoId, ITAG, 1)

	return url?.hostname.split('.')[0]
}

describe('live VP9 pool and the proxy address', () => {
	let fetchPlayer: Mock<typeof innertube.fetchPlayer>

	beforeEach(() => {
		// SAFETY: `fetchPlayer` is stubbed too, so nothing reads the client.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A stub cannot implement the client's private surface.
		spyOn(innertube, 'playbackInnertube').mockResolvedValue({} as Innertube)
		fetchPlayer = spyOn(innertube, 'fetchPlayer').mockResolvedValue(response('fresh'))
	})

	afterEach(() => {
		mock.restore()
	})

	it('serves the URLs resolution already has', async () => {
		seedPool('seeded', playerData('resolved'), rotationMark())

		expect(await segmentHost('seeded')).toBe('resolved')
		expect(fetchPlayer).not.toHaveBeenCalled()
	})

	it('leaves out URLs of a response that overlaps a rotation', async () => {
		const mark = rotationMark()
		await rotateProxy()
		seedPool('overlapped', playerData('old'), mark)

		expect(await segmentHost('overlapped')).toBe('fresh')
	})

	it('asks again when the address changed during a refresh', async () => {
		fetchPlayer.mockImplementationOnce(async () => {
			await rotateProxy()

			return response('old')
		})

		expect(await segmentHost('refreshed')).toBe('fresh')
	})
})

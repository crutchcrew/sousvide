import { sleep } from 'bun'
import { describe, expect, it } from 'bun:test'

import { engines } from '../../tests/harness/player-dom'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import type { PlayerSpec } from './player.state'

const { PlayerState } = await import('./player.state')

const A: PlayerSpec = { videoId: 'videoAAAAAA', type: 'video', title: 'A', poster: '' }

const B: PlayerSpec = { ...A, videoId: 'videoBBBBBB', title: 'B' }

describe('localPosition', () => {
	it('asks at each read whether to keep a position, for the video each engine plays', async () => {
		const refused = new Set<string>()

		const player = new PlayerState({
			backend: fakeBackend(),
			seekStep: 10,
			quality: 'auto',
			cellularQuality: 'auto',
			minimumQuality: '144p',
			localPosition: (videoId) => !refused.has(videoId),
		})

		player.load(A)
		const unmount = player.mount(document.createElement('video'), document.createElement('div'))
		await sleep(0)
		expect(engines[0]?.positions?.local).toBe(true)

		refused.add(A.videoId)
		player.load(B)
		await sleep(0)
		expect(engines.map(({ positions }) => positions?.local)).toEqual([false, true])
		unmount()
	})
})

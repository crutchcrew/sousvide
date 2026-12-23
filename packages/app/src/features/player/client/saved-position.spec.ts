import { sleep } from 'bun'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { PlayerEventMap } from '@sousvide/player'

import { savePositions } from './saved-position'

type PositionEvent = PlayerEventMap['position']

/** A player at `at`, whose positions the spec offers. */
function fakePlayer(at: { videoId: string; seconds: number | null }) {
	const handlers = new Set<(event: PositionEvent) => void>()

	return {
		handlers,
		offer: (videoId: string, seconds: number, leaving = false) => {
			for (const handler of handlers) {
				handler({ videoId, seconds, leaving })
			}
		},
		player: {
			videoId: at.videoId,
			position: () => at.seconds,
			on: (_name: string, handler: (event: PositionEvent) => void) => {
				handlers.add(handler)

				return () => {
					handlers.delete(handler)
				}
			},
		},
	}
}

function spyOnFetch() {
	return spyOn(globalThis, 'fetch')
}

describe('savePositions', () => {
	let fetchSpy: ReturnType<typeof spyOnFetch>

	beforeEach(() => {
		fetchSpy = spyOnFetch()
		fetchSpy.mockImplementation(
			Object.assign(async () => Response.json({}), { preconnect: fetch.preconnect }),
		)
	})

	afterEach(() => {
		mock.restore()
	})

	/* Each save as `[path, body]`, in order. */
	function saves() {
		return fetchSpy.mock.calls.map(([url, init]) => [url, init?.body])
	}

	it('saves the old video under its own id, even at the second the new one is at', () => {
		const { player, offer } = fakePlayer({ videoId: 'videoBBBBBB', seconds: null })
		savePositions(player)

		offer('videoAAAAAA', 40, true)
		offer('videoBBBBBB', 40, true)

		expect(saves()).toEqual([
			['/api/watch/videoAAAAAA', '{"progress":40}'],
			['/api/watch/videoBBBBBB', '{"progress":40}'],
		])
	})

	it('sends the old video now, and does not hold the new one up for its request', async () => {
		const first = Promise.withResolvers<Response>()
		fetchSpy.mockReturnValueOnce(first.promise)
		const { player, offer } = fakePlayer({ videoId: 'videoBBBBBB', seconds: null })
		savePositions(player)

		offer('videoAAAAAA', 10)
		offer('videoAAAAAA', 20)
		offer('videoAAAAAA', 20.5, true)
		offer('videoBBBBBB', 5)
		offer('videoBBBBBB', 15)

		const sent = [
			['/api/watch/videoAAAAAA', '{"progress":10}'],
			['/api/watch/videoAAAAAA', '{"progress":20.5}'],
			['/api/watch/videoBBBBBB', '{"progress":5}'],
		]

		expect(saves()).toEqual(sent)

		// The old request's end sends nothing of the new video's, which waits for its own.
		first.resolve(Response.json({}))
		await sleep(0)
		expect(saves()).toEqual([...sent, ['/api/watch/videoBBBBBB', '{"progress":15}']])
	})

	it('saves the current video once more when it goes away', () => {
		const { player, offer, handlers } = fakePlayer({ videoId: 'videoBBBBBB', seconds: 12 })
		const stop = savePositions(player)

		offer('videoBBBBBB', 5, true)
		stop()

		expect(saves().at(-1)).toEqual(['/api/watch/videoBBBBBB', '{"progress":12}'])
		expect(handlers.size).toBe(0)
	})
})

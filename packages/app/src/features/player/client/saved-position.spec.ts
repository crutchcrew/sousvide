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
		await sleep(0)
		expect(saves()).toEqual([
			['/api/watch/videoAAAAAA', '{"progress":10}'],
			['/api/watch/videoAAAAAA', '{"progress":20.5}'],
			['/api/watch/videoBBBBBB', '{"progress":5}'],
		])
		first.resolve(Response.json({}))
	})

	it('ends at the last position when an older request reaches the server after it', async () => {
		const stored = new Map()
		const slow = Promise.withResolvers<null>()
		let requests = 0
		fetchSpy.mockImplementation(
			Object.assign(
				async (...[url, init]: Parameters<typeof fetch>) => {
					requests += 1

					if (requests === 1) {
						await slow.promise
					}

					stored.set(url, init?.body)

					return Response.json({})
				},
				{ preconnect: fetch.preconnect },
			),
		)
		const { player, offer } = fakePlayer({ videoId: 'videoBBBBBB', seconds: null })
		const stop = savePositions(player)

		offer('videoAAAAAA', 10)
		offer('videoAAAAAA', 20, true)
		// Leaving again, as when a hidden page closes, has nothing to add.
		offer('videoAAAAAA', 20, true)
		stop()
		await sleep(0)
		expect(stored.get('/api/watch/videoAAAAAA')).toBe('{"progress":20}')
		expect(requests).toBe(2)

		slow.resolve(null)
		await sleep(0)
		expect(stored.get('/api/watch/videoAAAAAA')).toBe('{"progress":20}')
		expect(requests).toBe(3)
	})

	it('waits for a leaving save too, when the viewer comes back while it is on its way', async () => {
		const leaving = Promise.withResolvers<Response>()
		fetchSpy.mockReturnValueOnce(leaving.promise)
		const { player, offer } = fakePlayer({ videoId: 'videoAAAAAA', seconds: null })
		savePositions(player)

		offer('videoAAAAAA', 20, true)
		offer('videoAAAAAA', 500)
		expect(saves()).toHaveLength(1)

		leaving.resolve(Response.json({}))
		await sleep(0)
		expect(saves().slice(1)).toEqual([['/api/watch/videoAAAAAA', '{"progress":500}']])
	})

	it('does not repeat an old position over what a new player of the same video saved', async () => {
		// The server has the first position, but its answer is slow.
		const answer = Promise.withResolvers<Response>()
		fetchSpy.mockReturnValueOnce(answer.promise)
		const old = fakePlayer({ videoId: 'videoAAAAAA', seconds: 20 })
		const stop = savePositions(old.player)
		old.offer('videoAAAAAA', 10)
		stop()

		const next = fakePlayer({ videoId: 'videoAAAAAA', seconds: null })
		savePositions(next.player)
		next.offer('videoAAAAAA', 500)
		answer.resolve(Response.json({}))
		await sleep(0)

		expect(saves().at(-1)).toEqual(['/api/watch/videoAAAAAA', '{"progress":500}'])
	})

	it('saves an earlier position again once the old player sent a later one for it', async () => {
		const answer = Promise.withResolvers<Response>()
		fetchSpy.mockReturnValueOnce(answer.promise)
		const old = fakePlayer({ videoId: 'videoAAAAAA', seconds: null })
		savePositions(old.player)
		old.offer('videoAAAAAA', 10)

		const next = fakePlayer({ videoId: 'videoAAAAAA', seconds: null })
		savePositions(next.player)
		next.offer('videoAAAAAA', 100, true)
		next.offer('videoAAAAAA', 500)
		answer.resolve(Response.json({}))
		await sleep(0)
		next.offer('videoAAAAAA', 100)

		expect(saves().map(([, body]) => body)).toEqual([
			'{"progress":10}',
			'{"progress":100}',
			'{"progress":500}',
			'{"progress":100}',
		])
		await sleep(0)
	})

	it('saves a position again after its request failed', async () => {
		fetchSpy.mockResolvedValueOnce(Response.json({}, { status: 503 }))
		const { player, offer } = fakePlayer({ videoId: 'videoAAAAAA', seconds: null })
		savePositions(player)

		offer('videoAAAAAA', 20)
		await sleep(0)
		offer('videoAAAAAA', 20, true)
		await sleep(0)
		offer('videoAAAAAA', 20, true)

		expect(saves()).toHaveLength(2)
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

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { setImmediate as nextTurn } from 'node:timers/promises'

import { airplayPath } from '#/server/airplay-master'
import { airplayUrls } from '#/server/auth/token-service'
import * as upstream from '#/server/upstream-fetch'
import { apiContextStub } from '#tests/setup/astro'

import { airplayRelay } from './airplay'
import { createPlaylistSlots, PlaylistBusyError } from './airplay-playlist'

const VIDEO = 'DLOQOUWmRpI'

const MEDIA = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/1/'

const MIB = 1024 * 1024

/** A 64 KiB comment line, which is cheap to rewrite. */
const CHUNK = new TextEncoder().encode(`#${'x'.repeat(64 * 1024 - 2)}\n`)

let addressCount = 0

interface Receiver {
	response: Promise<Response>
	leave: () => void
}

/** Asks for a media playlist as a receiver that can leave. */
function receive(): Receiver {
	addressCount += 1
	const receiver = new AbortController()
	const exp = Math.floor(Date.now() / 1000) + 60
	const claims = { videoId: VIDEO, exp, name: 'media.m3u8', upstream: MEDIA } as const
	const sig = airplayUrls.sign(claims)
	const url = new URL(airplayPath(claims, sig), 'http://localhost')

	const context = apiContextStub(new Request(url, { signal: receiver.signal }), {
		params: { id: VIDEO, exp: `${exp}`, sig, name: claims.name },
		clientAddress: `10.223.0.${addressCount}`,
	})

	return {
		response: Promise.resolve(airplayRelay(context)),
		leave: () => {
			receiver.abort()
		},
	}
}

interface Source {
	/** Bytes the relay has taken from this upstream. */
	taken: number
	/** Aborts when the relay drops the download. */
	signal: AbortSignal | undefined
	/** Ends a stalled playlist. */
	finish: () => void
}

/** Every playlist fetched from now on is `size` bytes long and then stalls until it is finished. */
function stallingUpstream(size: number): Source[] {
	const sources: Source[] = []

	spyOn(upstream, 'upstreamFetch').mockImplementation(async (_url, { signal }) => {
		await Promise.resolve()
		const { promise: finished, resolve: finish } = Promise.withResolvers<null>()

		const source: Source = {
			taken: 0,
			signal,
			finish: () => {
				finish(null)
			},
		}

		sources.push(source)

		return new Response(
			new ReadableStream<Uint8Array>(
				{
					start(controller) {
						signal?.addEventListener('abort', () => {
							controller.error(new Error('aborted'))
						})
					},
					async pull(controller) {
						if (source.taken < size) {
							source.taken += CHUNK.byteLength
							controller.enqueue(CHUNK)
						} else {
							await finished

							if (signal?.aborted !== true) {
								controller.close()
							}
						}
					},
				},
				{ highWaterMark: 0 },
			),
		)
	})

	return sources
}

/** Lets every relay run until it waits for its upstream or for a slot. */
async function settle(sources: Source[]): Promise<void> {
	let before = -1
	let quiet = 0

	while (quiet < 10) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- each turn moves every relay one slice on
		await nextTurn()
		const taken = sources.reduce((sum, source) => sum + source.taken, 0)
		quiet = taken === before ? quiet + 1 : 0
		before = taken
	}
}

describe('AirPlay playlist work', () => {
	afterEach(() => {
		spyOn(upstream, 'upstreamFetch').mockRestore()
	})

	it('gives other requests a turn while it rewrites a long playlist', async () => {
		const segment = `https://rr4---sn-xxxx.googlevideo.com/videoplayback/sig/${'a'.repeat(1150)}/file/seg.ts`
		const text = `#EXTM3U\n${`#EXTINF:5.5,\n${segment}\n`.repeat(2474)}#EXT-X-ENDLIST\n`
		spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response(text))
		let turns = 0
		const counter = new AbortController()

		async function countTurns(): Promise<void> {
			while (!counter.signal.aborted) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- one count per turn of the event loop
				await nextTurn()
				turns += 1
			}
		}

		const counting = countTurns()
		const response = await receive().response
		counter.abort()
		await counting
		expect(response.status).toBe(200)
		const body = await response.text()
		expect(body.split('\n')).toHaveLength(2474 * 2 + 3)
		// 3 MB in slices of 64 KiB.
		expect(turns).toBeGreaterThan(40)
	})

	describe('with eight long playlists open', () => {
		let sources: Source[] = []
		let open: Receiver[] = []

		beforeEach(async () => {
			sources = stallingUpstream(2 * MIB)
			open = Array.from({ length: 8 }, () => receive())
			await settle(sources)
		})

		afterEach(async () => {
			for (const { leave } of open) {
				leave()
			}

			await Promise.all(open.map(async ({ response }) => response))
		})

		it('drops the ninth download, and starts it again when a receiver leaves', async () => {
			const ninth = receive()
			open.push(ninth)
			await settle(sources)
			expect(sources.map(({ taken }) => taken)).toEqual([
				...Array.from({ length: 8 }, () => 2 * MIB),
				MIB + CHUNK.byteLength,
			])
			expect(sources[8]?.signal?.aborted).toBe(true)

			const [first] = open
			first.leave()
			const left = await first.response
			expect(left.status).toBe(502)
			await settle(sources)
			expect(sources).toHaveLength(10)
			expect(sources[9]?.taken).toBe(2 * MIB)
			sources[9]?.finish()
			const response = await ninth.response
			expect(response.status).toBe(200)
			expect(await response.bytes()).toHaveLength(2 * MIB)
		})

		it('answers a short playlist without a slot', async () => {
			spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response('#EXTM3U\n'))
			const response = await receive().response
			expect(await response.text()).toBe('#EXTM3U\n')
		})

		it('refuses a long playlist once 64 are waiting, and takes one again when a receiver leaves', async () => {
			open.push(...Array.from({ length: 64 }, () => receive()))
			await settle(sources)
			const refused = await receive().response
			expect(refused.status).toBe(429)
			expect(refused.headers.get('retry-after')).toBe('2')

			const last = open.at(-1)
			last?.leave()
			const left = await last?.response
			expect(left?.status).toBe(502)
			const next = receive()
			open.push(next)
			await settle(sources)
			expect(await Promise.race([next.response, nextTurn('waiting')])).toBe('waiting')
		})
	})

	it('hands slots over in order and skips a waiter that left', async () => {
		const slots = createPlaylistSlots(1, 2)
		const { signal } = new AbortController()
		const leaver = new AbortController()
		const order: string[] = []
		const release = await slots.acquire(signal)
		const left = slots.acquire(leaver.signal)

		const second = slots.acquire(signal).then((free) => {
			order.push('second')

			return free
		})

		await expect(slots.acquire(signal)).rejects.toBeInstanceOf(PlaylistBusyError)
		leaver.abort()
		await expect(left).rejects.toThrow('left the queue')

		const third = slots.acquire(signal).then((free) => {
			order.push('third')

			return free
		})

		release()
		const releaseSecond = await second
		expect(order).toEqual(['second'])
		releaseSecond()
		const releaseThird = await third
		releaseThird()
		await slots.acquire(signal)
	})
})

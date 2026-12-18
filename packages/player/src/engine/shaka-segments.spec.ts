import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import { MediaHeader, NextRequestPolicy, UMPPartId } from 'googlevideo/protos'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'
import { Window } from 'happy-dom'

import { CacheManager, RequestMetadataManager } from 'googlevideo/utils'

import { sabrFormatFactory } from '../../tests/factories/sabr-format'

// Shaka reads browser globals when its bundle loads; requests below use a mocked fetch.
const page = new Window({ url: 'http://localhost' })

const browserGlobals = {
	window: page,
	self: page,
	document: page.document,
	navigator: page.navigator,
	location: page.location,
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const { default: shaka } = await import('@crutchcrew/shaka')

const { ShakaPlayerAdapter } = await import('./shaka-adapter')

describe('Shaka adapter segments', () => {
	afterAll(async () => {
		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})

	describe('with a reply carrying several segments of the requested format', () => {
		// Each segment is long enough to need a two-byte size varint, so headers split across chunks.
		const segments = [0, 1, 2].map((headerId) => new Uint8Array(300).fill(14 + headerId))
		const buffer = new CompositeBuffer()
		const writer = new UmpWriter(buffer)

		for (const [headerId, segment] of segments.entries()) {
			writer.write(
				UMPPartId.MEDIA_HEADER,
				MediaHeader.encode({ headerId, itag: 248, segmentNum: 14 + headerId }).finish(),
			)
			writer.write(UMPPartId.MEDIA, new Uint8Array([headerId, ...segment]))
			writer.write(UMPPartId.MEDIA_END, new Uint8Array([headerId]))
		}

		writer.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({}).finish())
		const bytes = new Uint8Array(buffer.getLength())
		let offset = 0

		for (const chunk of buffer.chunks) {
			bytes.set(chunk, offset)
			offset += chunk.length
		}

		it.each([
			['one byte per chunk', true],
			['whole, without a stream', false],
		] as const)('returns the first segment when the reply arrives %s', async (_, streaming) => {
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					for (let index = 0; index < bytes.length; index += 1) {
						controller.enqueue(bytes.slice(index, index + 1))
					}

					controller.close()
				},
			})

			const reply = new Response(streaming ? body : bytes, {
				headers: { 'content-type': 'application/vnd.yt-ump' },
			})

			if (!streaming) {
				Object.defineProperty(reply, 'body', { value: null })
			}

			const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply)
			const player = new shaka.Player()
			const metadata = new RequestMetadataManager()
			const cache = new CacheManager()
			const adapter = new ShakaPlayerAdapter()
			const uri = 'https://rr1.googlevideo.com/videoplayback?rn=1'

			metadata.setRequestMetadata(uri, {
				isSABR: true,
				format: sabrFormatFactory.build({ itag: 248 }),
				timestamp: Date.now(),
			})
			adapter.initialize(player, metadata, cache)

			try {
				const networking = player.getNetworkingEngine()

				if (!networking) {
					throw new Error('Networking engine missing')
				}

				const request = shaka.net.NetworkingEngine.makeRequest([uri], {
					...shaka.net.NetworkingEngine.defaultRetryParameters(),
					maxAttempts: 1,
					timeout: 0,
				})

				const operation: Shaka.extern.IAbortableOperation<Shaka.extern.Response> =
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request)

				const response = await operation.promise

				expect(shaka.util.BufferUtils.toUint8(response.data)).toEqual(segments[0])
			} finally {
				adapter.dispose()
				cache.dispose()
				await player.destroy()
				fetchSpy.mockRestore()
			}
		})
	})
})

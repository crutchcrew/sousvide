import { describe, expect, it } from 'bun:test'

import { MediaHeader, NextRequestPolicy } from 'googlevideo/protos'
import { SabrUmpProcessor, type SabrRequestMetadata } from 'googlevideo/sabr-streaming-adapter'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

import { CacheManager } from 'googlevideo/utils'

import { sabrFormatFactory } from '../../tests/factories/sabr-format'

function reply() {
	const buffer = new CompositeBuffer()
	const writer = new UmpWriter(buffer)
	const segment = new Uint8Array(4096).fill(14)
	let mediaOffset = 0

	// An unknown multi-byte part type exercises incomplete type varints too.
	writer.write(128, new Uint8Array([0]))

	for (const headerId of [0, 1, 2]) {
		writer.write(
			20,
			MediaHeader.encode({ headerId, itag: 313, segmentNum: 14 + headerId }).finish(),
		)

		if (headerId === 0) {
			mediaOffset = buffer.getLength()
		}

		const media = new Uint8Array(segment.length + 1).fill(14 + headerId)
		media[0] = headerId
		writer.write(21, media)
		writer.write(22, new Uint8Array([headerId]))
	}

	writer.write(35, NextRequestPolicy.encode({ backoffTimeMs: 123 }).finish())

	const bytes = new Uint8Array(buffer.getLength())
	let offset = 0

	for (const chunk of buffer.chunks) {
		bytes.set(chunk, offset)
		offset += chunk.length
	}

	return { bytes, mediaOffset, segment }
}

// The adapter feeds whole chunks to this processor and needs the first segment a reply completes, not a later one
describe('SabrUmpProcessor', () => {
	it.each([
		['inside type varint', 0],
		['after type', 1],
		['inside size varint', 2],
		['after header with no payload', 3],
		['inside payload', 1024],
		['whole reply', undefined],
	] as const)('returns segment 14 and matching metadata: %s', async (_, split) => {
		const { bytes, mediaOffset, segment } = reply()

		const metadata: SabrRequestMetadata = {
			timestamp: Date.now(),
			isSABR: true,
			format: sabrFormatFactory.build({ itag: 313 }),
		}

		const cache = new CacheManager()
		const processor = new SabrUmpProcessor(metadata, cache)
		const splitOffset = split === 0 ? 1 : mediaOffset + (split ?? 0)

		try {
			if (split !== undefined) {
				expect(await processor.processChunk(bytes.subarray(0, splitOffset))).toBeUndefined()
			}

			const result = await processor.processChunk(
				bytes.subarray(split === undefined ? 0 : splitOffset),
			)

			expect({ result, streamInfo: metadata.streamInfo }).toMatchObject({
				result: { done: true, data: segment },
				streamInfo: { mediaHeader: { segmentNum: 14 } },
			})
			expect(metadata.streamInfo?.nextRequestPolicy).toBeUndefined()
		} finally {
			cache.dispose()
		}
	})
})

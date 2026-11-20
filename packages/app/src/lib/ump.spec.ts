import { describe, expect, it } from 'bun:test'

import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

import { readUmpVarInt, umpVarIntLength } from './ump'

describe('readUmpVarInt', () => {
	it.each([
		[0, 1],
		[127, 1],
		[128, 2],
		[16_383, 2],
		[16_384, 3],
		[2_097_151, 3],
		[2_097_152, 4],
		[268_435_455, 4],
		[268_435_456, 5],
		[4_294_967_295, 5],
	])('reads %d from the %d bytes googlevideo writes', (value, length) => {
		const buffer = new CompositeBuffer()
		// A part's type is the first varint UmpWriter writes.
		new UmpWriter(buffer).write(value, new Uint8Array())
		const [bytes] = buffer.chunks

		expect({ length: umpVarIntLength(bytes[0]), value: readUmpVarInt(bytes) }).toEqual({
			length,
			value,
		})
	})
})

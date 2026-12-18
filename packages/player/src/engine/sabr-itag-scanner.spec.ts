import { describe, expect, it } from 'bun:test'

import { FormatInitializationMetadata, MediaHeader } from 'googlevideo/protos'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

import { SabrItagScanner } from './sabr-itag-scanner'

function reply() {
	const buffer = new CompositeBuffer()
	const writer = new UmpWriter(buffer)
	writer.write(20, MediaHeader.encode({ itag: 251 }).finish())
	writer.write(21, new Uint8Array(128_000).fill(255))
	writer.write(42, FormatInitializationMetadata.encode({ formatId: { itag: 140 } }).finish())
	writer.write(20, MediaHeader.encode({ formatId: { itag: 137 } }).finish())
	writer.write(20, MediaHeader.encode({ itag: 251 }).finish())
	writer.write(42, new Uint8Array(4097).fill(255))

	return buffer.chunks
}

describe('SABR itag scanner', () => {
	it.each([1, 2, 7, 1024])(
		'tracks unique reply itags across %i-byte chunks while skipping media',
		(size) => {
			const scanner = new SabrItagScanner()

			for (const chunk of reply()) {
				for (let offset = 0; offset < chunk.length; offset += size) {
					scanner.push(chunk.subarray(offset, offset + size))
				}
			}

			expect(scanner.itags).toEqual([251, 140, 137])
		},
	)

	it('caps reply itags at ten', () => {
		const buffer = new CompositeBuffer()
		const writer = new UmpWriter(buffer)

		for (let itag = 140; itag < 152; itag += 1) {
			writer.write(20, MediaHeader.encode({ itag }).finish())
		}

		const scanner = new SabrItagScanner()

		for (const chunk of buffer.chunks) {
			scanner.push(chunk)
		}

		expect(scanner.itags).toEqual(Array.from({ length: 10 }, (_, index) => 140 + index))
	})

	it('contains invalid metadata without throwing', () => {
		const scanner = new SabrItagScanner()

		expect(() => {
			for (const chunk of [new Uint8Array([20, 1, 255]), new Uint8Array([21, 0])]) {
				scanner.push(chunk)
			}
		}).not.toThrow()
		expect(scanner.itags).toEqual([])
	})
})

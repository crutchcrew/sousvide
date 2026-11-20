import { describe, expect, it } from 'bun:test'

import { zipSync } from 'fflate'

import { TakeoutFormatError } from '../takeout'
import { MissingNewPipeDatabaseError } from './common'
import { extractNewPipeDatabase } from './zip'

describe('import ZIP reading', () => {
	it('rejects declared size, entry count, and missing database', () => {
		expect(() =>
			extractNewPipeDatabase(zipSync({ 'newpipe.db': new Uint8Array(100) }), 99),
		).toThrow('decompression limit')

		const entries = Object.fromEntries(
			Array.from({ length: 51 }, (_, index) => [String(index), new Uint8Array(0)]),
		)

		expect(() => extractNewPipeDatabase(zipSync(entries))).toThrow('50 entries')
		expect(() => extractNewPipeDatabase(zipSync({ 'other.db': new Uint8Array(0) }))).toThrow(
			'newpipe.db',
		)
	})

	it('stops inflation at the cap even when declared size is forged', () => {
		const bytes = zipSync({ 'newpipe.db': new Uint8Array(200_000) })
		const view = new DataView(bytes.buffer)

		for (let index = 0; index < bytes.length - 46; index += 1) {
			if (view.getUint32(index, true) === 0x02_01_4b_50) {
				view.setUint32(index + 24, 10, true)
			}
		}

		expect(() => extractNewPipeDatabase(bytes, 10_000)).toThrow('decompression limit')
	})

	it('rejects malformed ZIPs and does not extract paths', () => {
		expect(() => extractNewPipeDatabase(new Uint8Array(2))).toThrow('Invalid')
		expect(() => extractNewPipeDatabase(zipSync({ '../newpipe.db': new Uint8Array(0) }))).toThrow(
			'newpipe.db',
		)
		const stored = zipSync({ 'newpipe.db': new Uint8Array([1, 2, 3]) }, { level: 0 })
		expect(extractNewPipeDatabase(stored)).toEqual(new Uint8Array([1, 2, 3]))
	})

	it('rejects oversized local declarations even when the directory claims a small database', () => {
		const bytes = zipSync({ 'newpipe.db': new Uint8Array(10) })
		new DataView(bytes.buffer).setUint32(22, 101, true)
		expect(() => extractNewPipeDatabase(bytes, 100)).toThrow('decompression limit')
	})

	it('tells a missing database apart from a damaged archive by type, not by message', () => {
		const missing = zipSync({ 'other.db': new Uint8Array(1) })

		const entries = Object.fromEntries(
			Array.from({ length: 51 }, (_, index) => [String(index), new Uint8Array(0)]),
		)

		expect(() => extractNewPipeDatabase(missing)).toThrow(MissingNewPipeDatabaseError)

		for (const damaged of [
			() => extractNewPipeDatabase(new Uint8Array(2)),
			() => extractNewPipeDatabase(zipSync(entries)),
			() => extractNewPipeDatabase(zipSync({ 'newpipe.db': new Uint8Array(100) }), 99),
		]) {
			expect(damaged).toThrow(TakeoutFormatError)
			expect(damaged).not.toThrow(MissingNewPipeDatabaseError)
		}
	})
})

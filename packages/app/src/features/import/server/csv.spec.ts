import { describe, expect, it } from 'bun:test'

import { parseCsvTable, TakeoutFormatError } from './csv'

describe('parseCsvTable', () => {
	it('rejects a very wide header before building records', () => {
		const csv = `${'a,'.repeat(10_000)}\n${'x\n'.repeat(50_000)}`
		const started = performance.now()

		expect(() => parseCsvTable(csv)).toThrow(TakeoutFormatError)
		expect(performance.now() - started).toBeLessThan(2000)
	})

	it('parses many rows of a normal header quickly', () => {
		const csv = `a,b,c\n${'1,2,3\n'.repeat(100_000)}`
		const started = performance.now()

		expect(parseCsvTable(csv).records).toHaveLength(100_000)
		expect(performance.now() - started).toBeLessThan(5000)
	})

	it('accepts exactly 64 columns', () => {
		const header = Array.from({ length: 64 }, (_, i) => `c${i}`).join(',')

		expect(parseCsvTable(header).columns).toHaveLength(64)
	})
})

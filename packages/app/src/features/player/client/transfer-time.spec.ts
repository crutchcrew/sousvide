import { describe, expect, it } from 'bun:test'

import { transferTimeMs } from './transfer-time'

describe('transferTimeMs', () => {
	// Sent at 10 s, headers after 300 ms of latency, the whole body 200 ms later.
	const liveSegment = {
		deltaTimeMs: 500,
		requestStartTime: 10_000,
		timeToFirstByte: 300,
		now: 10_500,
	}

	it('removes the latency from a sample timed from the request', () => {
		expect(transferTimeMs(liveSegment)).toBe(200)
	})

	it('keeps a sample already timed from the headers', () => {
		expect(transferTimeMs({ ...liveSegment, deltaTimeMs: 150 })).toBe(150)
	})

	it('credits a body that arrived within 50 ms of the headers with 50 ms', () => {
		expect(transferTimeMs({ ...liveSegment, now: 10_310 })).toBe(50)
	})

	it("keeps Shaka's time when the whole request took less than 50 ms", () => {
		expect(
			transferTimeMs({ ...liveSegment, deltaTimeMs: 30, timeToFirstByte: 10, now: 10_030 }),
		).toBe(30)
	})

	it("keeps a later report's short time when the headers came long before", () => {
		expect(transferTimeMs({ ...liveSegment, deltaTimeMs: 20, now: 12_000 })).toBe(20)
	})

	it('passes a sample on unchanged without the time to first byte', () => {
		expect(transferTimeMs({ ...liveSegment, timeToFirstByte: undefined })).toBe(500)
	})

	it('passes a sample on unchanged without the request start', () => {
		expect(transferTimeMs({ ...liveSegment, requestStartTime: null, deltaTimeMs: 3 })).toBe(3)
	})
})

import { describe, expect, it } from 'bun:test'

import {
	BANDWIDTH_MAX_AGE_MS,
	CONNECTION_SETTLE_MS,
	connectionKey,
	estimateToSave,
	LIVE_DEFAULT_ESTIMATE,
	savedEstimate,
	seedEstimate,
	SHARED_CONNECTION,
	VOD_DEFAULT_ESTIMATE,
	withEstimate,
} from './bandwidth-memory'

const now = 1_794_000_000_000

const twoDaysAgo = now - 2 * 24 * 60 * 60_000

describe('bandwidth memory', () => {
	describe('connectionKey', () => {
		it.each(['cellular', 'wifi', 'ethernet', 'bluetooth', 'wimax'])('keeps %s apart', (type) => {
			expect(connectionKey(type)).toBe(type)
		})

		it.each([undefined, 'unknown', 'none', 'other', 'mixed'])('shares one value for %p', (type) => {
			expect(connectionKey(type)).toBe(SHARED_CONNECTION)
		})
	})

	describe('savedEstimate', () => {
		const estimates = {
			wifi: { bitsPerSecond: 40_000_000, savedAt: twoDaysAgo },
			cellular: { bitsPerSecond: 8_000_000, savedAt: now - BANDWIDTH_MAX_AGE_MS - 1 },
		}

		it('returns the estimate of the connection, up to 30 days old', () => {
			expect(savedEstimate(estimates, 'wifi', now)).toBe(40_000_000)
		})

		it('forgets an estimate older than 30 days', () => {
			expect(savedEstimate(estimates, 'cellular', now)).toBeNull()
		})

		it("doesn't fall back to another connection's estimate", () => {
			expect(savedEstimate(estimates, 'ethernet', now)).toBeNull()
		})
	})

	describe('withEstimate', () => {
		it('sets the connection and keeps the others that are current', () => {
			const estimates = withEstimate(
				{
					wifi: { bitsPerSecond: 40_000_000, savedAt: twoDaysAgo },
					ethernet: { bitsPerSecond: 90_000_000, savedAt: now - BANDWIDTH_MAX_AGE_MS - 1 },
					cellular: { bitsPerSecond: 6_000_000, savedAt: twoDaysAgo },
				},
				'cellular',
				{ bitsPerSecond: 8_000_000, savedAt: now },
			)

			expect(estimates).toEqual({
				wifi: { bitsPerSecond: 40_000_000, savedAt: twoDaysAgo },
				cellular: { bitsPerSecond: 8_000_000, savedAt: now },
			})
		})
	})

	describe('seedEstimate', () => {
		it('starts a VOD from the saved estimate', () => {
			expect(seedEstimate({ saved: 20_000_000, live: false })).toBe(20_000_000)
		})

		it("starts a VOD from Shaka's guess when nothing is saved", () => {
			expect(seedEstimate({ saved: null, live: false })).toBe(VOD_DEFAULT_ESTIMATE)
		})

		it.each([null, 1_000_000, 20_000_000])(
			'starts a live stream from 5 Mbps whatever is saved (%p)',
			(saved) => {
				expect(seedEstimate({ saved, live: true })).toBe(LIVE_DEFAULT_ESTIMATE)
			},
		)
	})

	describe('estimateToSave', () => {
		const measured = {
			estimate: 12_345_678,
			seed: 20_000_000,
			live: false,
			connectionChangedAt: null,
			now,
		}

		it("keeps a VOD's measured estimate", () => {
			expect(estimateToSave(measured)).toBe(12_345_678)
		})

		it('never keeps a live estimate', () => {
			expect(estimateToSave({ ...measured, live: true })).toBeNull()
		})

		it('keeps nothing before Shaka has samples, so an old seed is not renewed', () => {
			expect(estimateToSave({ ...measured, estimate: 20_000_000 })).toBeNull()
		})

		it.each([0, -1, Number.NaN, Infinity])('keeps nothing for %p', (estimate) => {
			expect(estimateToSave({ ...measured, estimate })).toBeNull()
		})

		it('keeps nothing within 15 s of a connection change', () => {
			expect(
				estimateToSave({ ...measured, connectionChangedAt: now - CONNECTION_SETTLE_MS + 1 }),
			).toBeNull()
		})

		it('keeps the estimate again 15 s after a connection change', () => {
			expect(estimateToSave({ ...measured, connectionChangedAt: now - CONNECTION_SETTLE_MS })).toBe(
				12_345_678,
			)
		})
	})
})

import { describe, expect, it } from 'bun:test'

import { playerTrackFactory } from '../../tests/factories/player-track'
import { DECODE_CAP_MAX_AGE_MS } from './decode-caps'
import {
	afterFailedProbe,
	afterSmoothAtCap,
	capStep,
	decodeProbe,
	nextSmoothRun,
	PROBE_AFTER_MS,
	PROBE_BACKOFF_MS,
	probeBackoffUntil,
	recoveredDecodeCaps,
	recoveredDecodeLimits,
	RECOVERY_MS,
} from './decode-recovery'

const now = 1_794_000_000_000

describe('decode recovery', () => {
	/** Variants of 60 fps VP9 unless a spec says otherwise, none of them active. */
	const variantTrack = playerTrackFactory.params({
		frameRate: 60,
		videoCodec: 'vp09.00.51.08',
		active: false,
	})

	/** The 2 s check of a `vp9p60` pick that kept up. */
	const smoothCheck = { key: 'vp9p60', verdict: 'smooth' } as const

	/** A run of smooth 2 s checks of a 1080p (or `height`) manual pick of `vp9p60`. */
	function played(checks: number, height = 1080) {
		return Array.from({ length: checks }).reduce<ReturnType<typeof nextSmoothRun>>(
			(run) => nextSmoothRun(run, { ...smoothCheck, height }, 2000),
			null,
		)
	}

	describe('recovery after a manual pick', () => {
		const caps = [{ key: 'vp9p60', height: 720, savedAt: now - 1000 }]

		it('raises the cap to a pick above it that played 30 s without falling behind', () => {
			const run = played(RECOVERY_MS / 2000)

			expect(run).toEqual({ key: 'vp9p60', height: 1080, playedMs: RECOVERY_MS })
			expect(run && recoveredDecodeCaps(caps, run, now)).toEqual([
				{ key: 'vp9p60', height: 1080, savedAt: now },
			])
		})

		it('keeps the cap before 30 s have played', () => {
			const run = played(RECOVERY_MS / 2000 - 1)

			expect(run && recoveredDecodeCaps(caps, run, now)).toBeNull()
		})

		it('keeps the cap for a pick at or below it', () => {
			const run = played(RECOVERY_MS / 2000, 720)

			expect(run && recoveredDecodeCaps(caps, run, now)).toBeNull()
		})

		it('ends the run when decoding falls behind', () => {
			expect(
				nextSmoothRun(played(10), { key: 'vp9p60', height: 1080, verdict: 'behind' }, 2000),
			).toBeNull()
		})

		it('keeps the run without counting a check that says nothing', () => {
			expect(
				nextSmoothRun(played(10), { key: 'vp9p60', height: 1080, verdict: 'unknown' }, 2000),
			).toEqual({ key: 'vp9p60', height: 1080, playedMs: 20_000 })
		})

		it('starts over at another size', () => {
			expect(
				nextSmoothRun(played(10), { key: 'vp9p60', height: 1440, verdict: 'smooth' }, 2000),
			).toEqual({ key: 'vp9p60', height: 1440, playedMs: 2000 })
		})
	})

	describe('probing above a cap', () => {
		const tracks = [480, 720, 1080].map((height) =>
			variantTrack.build({ width: (height * 16) / 9, height }),
		)

		const vp9Cap = { key: 'vp9p60', height: 720, savedAt: now - 1000 }
		const step = { top: 720, next: 1080, keys: ['vp9p60'] }
		const smoothAtCap = { key: 'vp9p60', smoothMs: PROBE_AFTER_MS, failures: 0, failedAt: 0 }
		const due = { caps: [vp9Cap], strikes: [], probes: [smoothAtCap] }

		describe('capStep', () => {
			it('is the highest height the caps allow, the next, and the caps keeping it out', () => {
				expect(capStep(tracks, [vp9Cap], now)).toEqual(step)
			})

			it('is null when the caps keep no height out', () => {
				expect(capStep(tracks, [{ ...vp9Cap, height: 1080 }], now)).toBeNull()
			})

			it('names every cap that keeps the next height out, and no other', () => {
				const mixed = [
					...tracks,
					variantTrack.build({ width: 1920, height: 1080, frameRate: 30 }),
					variantTrack.build({
						width: 1920,
						height: 1080,
						frameRate: 30,
						videoCodec: 'avc1.640028',
					}),
				]

				const caps = [
					vp9Cap,
					{ key: 'vp9', height: 720, savedAt: now - 1000 },
					{ key: 'h264', height: 1080, savedAt: now - 1000 },
					{ key: 'av01', height: 480, savedAt: now - 1000 },
				]

				expect(capStep(mixed, caps, now)).toEqual({ ...step, keys: ['vp9p60', 'vp9'] })
			})
		})

		describe('afterSmoothAtCap', () => {
			it('adds the time to each capped key, across loads', () => {
				const first = afterSmoothAtCap(
					{ caps: [vp9Cap], strikes: [], probes: [] },
					{ keys: ['vp9p60'], elapsedMs: 4000 },
					now,
				)

				expect(afterSmoothAtCap(first, { keys: ['vp9p60'], elapsedMs: 2000 }, now).probes).toEqual([
					{ ...smoothAtCap, smoothMs: 6000 },
				])
			})

			it('stops counting at 10 minutes, so the stored time stops changing', () => {
				const due10 = afterSmoothAtCap(
					{ caps: [vp9Cap], strikes: [], probes: [] },
					{ keys: ['vp9p60'], elapsedMs: PROBE_AFTER_MS - 1000 },
					now,
				)

				expect(afterSmoothAtCap(due10, { keys: ['vp9p60'], elapsedMs: 2000 }, now).probes).toEqual([
					{ ...smoothAtCap, smoothMs: PROBE_AFTER_MS },
				])
			})

			it('keeps no time for a key without a cap', () => {
				expect(
					afterSmoothAtCap(
						{ caps: [], strikes: [], probes: [] },
						{ keys: ['vp9p60'], elapsedMs: 2000 },
						now,
					),
				).toEqual({ caps: [], strikes: [], probes: [] })
			})
		})

		describe('decodeProbe', () => {
			it("raises the cap to the video's next height after 10 smooth minutes at it", () => {
				expect(decodeProbe(due, step, now)).toEqual([{ ...vp9Cap, height: 1080 }])
			})

			it('waits for 10 minutes', () => {
				const early = { ...due, probes: [{ ...smoothAtCap, smoothMs: PROBE_AFTER_MS - 2000 }] }

				expect(decodeProbe(early, step, now)).toBeNull()
			})

			it('waits for every cap that keeps the next height out', () => {
				const vp9 = { key: 'vp9', height: 720, savedAt: now - 1000 }
				const both = { ...due, caps: [vp9Cap, vp9] }

				expect(decodeProbe(both, { ...step, keys: ['vp9p60', 'vp9'] }, now)).toBeNull()
			})

			it('waits out the backoff after a try fell behind', () => {
				const failed = { ...smoothAtCap, failures: 1, failedAt: now - PROBE_BACKOFF_MS + 1000 }

				expect(decodeProbe({ ...due, probes: [failed] }, step, now)).toBeNull()
				expect(decodeProbe({ ...due, probes: [failed] }, step, now + 1000)).toEqual([
					{ ...vp9Cap, height: 1080 },
				])
			})
		})

		describe('probeBackoffUntil', () => {
			const cap = { ...vp9Cap, savedAt: now }

			it('waits 7 days after the first failure, doubling after each further one', () => {
				expect(
					[1, 2].map((failures) =>
						probeBackoffUntil({ ...smoothAtCap, failures, failedAt: now }, cap),
					),
				).toEqual([now + PROBE_BACKOFF_MS, now + 2 * PROBE_BACKOFF_MS])
			})

			it("never waits past the cap's expiry", () => {
				expect(probeBackoffUntil({ ...smoothAtCap, failures: 4, failedAt: now }, cap)).toBe(
					now + DECODE_CAP_MAX_AGE_MS,
				)
			})

			it('waits for nothing before a failure', () => {
				expect(probeBackoffUntil(smoothAtCap, cap)).toBe(Number.NEGATIVE_INFINITY)
			})
		})

		describe('afterFailedProbe', () => {
			it('starts the smooth time over and counts the failure', () => {
				const once = afterFailedProbe(due, 'vp9p60', now - 1000)

				expect(afterFailedProbe(once, 'vp9p60', now).probes).toEqual([
					{ key: 'vp9p60', smoothMs: 0, failures: 2, failedAt: now },
				])
			})

			it('keeps nothing for a key without a cap', () => {
				expect(afterFailedProbe(due, 'av01', now)).toEqual(due)
			})
		})

		describe('recoveredDecodeLimits', () => {
			it("raises the cap and starts the key's probe state over", () => {
				const run = { key: 'vp9p60', height: 1080, playedMs: RECOVERY_MS }

				expect(recoveredDecodeLimits(due, run, now)).toEqual({
					caps: [{ key: 'vp9p60', height: 1080, savedAt: now }],
					strikes: [],
					probes: [],
				})
			})
		})
	})
})

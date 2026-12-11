import { describe, expect, it } from 'bun:test'

import { Parser } from 'youtubei.js'

import { youtubeLockupFactory } from '#tests/factories/youtube'

import { parseDuration, parseLockup, parseScheduled } from './youtube'

// A fixed clock so relative-date uploadedAt values are reproducible (2027-01-11T13:20:00Z).
const NOW = 1_800_000_000_000

// ---------------------------------------------------------------------------
// Parser inputs
// ---------------------------------------------------------------------------

const lockupCases = {
	video: {
		id: 'DLOQOUWmRpI',
		title: 'A test video',
		durationText: '11:55',
		metadataParts: ['554K views', '8 hours ago'],
	},
	short: {
		id: 'p-EXFD_DHmc',
		title: 'A test short',
		contentType: 'SHORT' as const,
	},
	livestream: {
		id: 'nI725iVsyoQ',
		title: 'A live test stream',
		live: true,
		metadataParts: ['1.1K watching'],
	},
	upcoming: {
		id: 'V-yY8Q3hdgc',
		title: 'An upcoming test stream',
		metadataParts: ['Scheduled for 2/20/27, 12:00 AM'],
	},
	vod: {
		id: 'Z1sqWFs86uU',
		title: 'A completed test stream',
		durationText: '3:38:11',
		metadataParts: ['929K views', 'Streamed 6 days ago'],
	},
	station: {
		id: '-OfA04BD4GA',
		title: 'A test station',
		contentType: 'STATION' as const,
	},
	mix: {
		id: 'RD-OfA04BD4GA',
		title: 'A test mix',
		contentType: 'PLAYLIST' as const,
	},
	'members-only': {
		id: 'hPWDjkoiwUU',
		title: 'A members-only test video',
		durationText: '15:16',
		metadataParts: ['1 day ago'],
		membersOnly: true,
	},
}

type LockupCase = keyof typeof lockupCases

async function loadLockup(caseName: LockupCase) {
	return Parser.parseItem(youtubeLockupFactory.transient(lockupCases[caseName]).build())
}

// ---------------------------------------------------------------------------
// parseDuration (also covered in youtube-parse.spec.ts, extras here)
// ---------------------------------------------------------------------------

describe('youtube lockup parsing', () => {
	describe('parseDuration extras', () => {
		it('parses 3:38:11 → 13091', () => {
			expect(parseDuration('3:38:11')).toBe(13_091)
		})
		it('parses 11:55 → 715', () => {
			expect(parseDuration('11:55')).toBe(715)
		})
		it('parses 15:16 → 916', () => {
			expect(parseDuration('15:16')).toBe(916)
		})
		it('returns null for LIVE text', () => {
			expect(parseDuration('LIVE')).toBeNull()
		})
	})

	// ---------------------------------------------------------------------------
	// parseScheduled extras
	// ---------------------------------------------------------------------------

	describe('parseScheduled extras', () => {
		it('parses "2/20/27, 12:00 AM" (UTC upcoming) → epoch', () => {
			expect(parseScheduled('2/20/27, 12:00 AM')).toBe(Date.UTC(2027, 1, 20, 0, 0))
		})
	})

	// ---------------------------------------------------------------------------
	// parseLockup — per-scenario tests
	// ---------------------------------------------------------------------------

	describe('parseLockup', () => {
		// -----------------------------------------------------------------------
		// video
		// -----------------------------------------------------------------------
		it('video: type=video, duration=715, no scheduledAt, not membersOnly', async () => {
			const node = await loadLockup('video')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('video')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBe(715)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('DLOQOUWmRpI')
		})

		// -----------------------------------------------------------------------
		// short
		// -----------------------------------------------------------------------
		it('short: type=short, no duration, no scheduledAt', async () => {
			const node = await loadLockup('short')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('short')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('p-EXFD_DHmc')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
		})

		it('short: reads views from the accessibility label', async () => {
			const node = await loadLockup('short')
			expect(parseLockup(node, { now: NOW })?.views).toBe(2_800_000)
		})

		it('short: a view count in the title does not count as views', () => {
			const node = Parser.parseItem(
				youtubeLockupFactory
					.transient({ ...lockupCases.short, title: 'How I got 1 million views' })
					.build(),
			)

			expect(parseLockup(node, { now: NOW })?.views).toBe(2_800_000)
		})

		// -----------------------------------------------------------------------
		// livestream (live now)
		// -----------------------------------------------------------------------
		it('livestream: type=livestream, no duration, no scheduledAt', async () => {
			const node = await loadLockup('livestream')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('livestream')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('nI725iVsyoQ')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
		})

		it('livestream: reads "1.1K watching" as the viewers, not as views', async () => {
			const result = parseLockup(await loadLockup('livestream'), { now: NOW })

			expect(result).toMatchObject({ views: 0, liveViewers: 1100 })
		})

		it('leaves liveViewers off a lockup that is not live', async () => {
			const result = parseLockup(await loadLockup('vod'), { now: NOW })

			expect(result).not.toHaveProperty('liveViewers')
		})

		// -----------------------------------------------------------------------
		// upcoming (scheduled stream, UTC metadata)
		// The generated metadata is "Scheduled for 2/20/27, 12:00 AM" = 2027-02-20T00:00:00Z.
		// -----------------------------------------------------------------------
		it('upcoming: type=livestream, scheduledAt parsed from metadata text', async () => {
			const node = await loadLockup('upcoming')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('livestream')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('V-yY8Q3hdgc')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBeNull()
			// UTC: "Scheduled for 2/20/27, 12:00 AM" = 2027-02-20T00:00:00Z.
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBe(Date.UTC(2027, 1, 20, 0, 0))
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
		})

		// -----------------------------------------------------------------------
		// vod (finished stream, "Streamed X days ago")
		// -----------------------------------------------------------------------
		it('vod: type=vod, duration=13091, no scheduledAt', async () => {
			const node = await loadLockup('vod')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('vod')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('Z1sqWFs86uU')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBe(13_091)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
		})

		// -----------------------------------------------------------------------
		// vod from streams tab (fromStreamsTab: true forces vod regardless of text)
		// -----------------------------------------------------------------------
		it('vod from streams tab: type=vod when fromStreamsTab=true', async () => {
			// Use ordinary video metadata (no "Streamed" text) with fromStreamsTab=true.
			const node = await loadLockup('video')
			const result = parseLockup(node, { now: NOW, fromStreamsTab: true })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('vod')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBe(715)
		})

		// -----------------------------------------------------------------------
		// station
		// -----------------------------------------------------------------------
		it('station: type=station, no duration, no scheduledAt', async () => {
			const node = await loadLockup('station')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('station')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('-OfA04BD4GA')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
		})

		// -----------------------------------------------------------------------
		// mix → null
		// -----------------------------------------------------------------------
		it('mix (PLAYLIST): returns null', async () => {
			const node = await loadLockup('mix')
			const result = parseLockup(node, { now: NOW })
			expect(result).toBeNull()
		})

		// -----------------------------------------------------------------------
		// members-only
		// -----------------------------------------------------------------------
		it('members-only: membersOnly=true, type=video, duration=916', async () => {
			const node = await loadLockup('members-only')
			const result = parseLockup(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(true)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('video')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('hPWDjkoiwUU')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBe(916)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
		})

		// -----------------------------------------------------------------------
		// premiere — not recorded; unverified
		// -----------------------------------------------------------------------
		// oxlint-disable-next-line eslint/no-empty-function
		it.todo('premiere: type=video with scheduledAt (Premieres... text) — no scenario yet', () => {})
	})
})

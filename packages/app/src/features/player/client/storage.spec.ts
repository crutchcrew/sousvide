import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from 'bun:test'

import { Window } from 'happy-dom'

import { DECODE_CAP_MAX_AGE_MS, STRIKE_MAX_AGE_MS } from './decode-caps'
import {
	readBandwidth,
	readDecodeLimits,
	readVolume,
	writeBandwidth,
	writeDecodeLimits,
	writeVolume,
} from './storage'

const DEFAULT_VOLUME = { level: 1, muted: false }

describe('player storage', () => {
	beforeAll(() => {
		globalThis.localStorage = new Window({ url: 'http://localhost' }).localStorage
	})

	beforeEach(() => {
		localStorage.clear()
	})

	afterEach(() => {
		mock.restore()
	})

	afterAll(() => {
		Reflect.deleteProperty(globalThis, 'localStorage')
	})

	describe('readVolume', () => {
		it('returns full volume unmuted when nothing is stored', () => {
			expect(readVolume()).toEqual(DEFAULT_VOLUME)
		})

		it('returns a stored level and muted state', () => {
			localStorage.setItem('youtube_player_volume', '{"level":0.4,"muted":true}')

			expect(readVolume()).toEqual({ level: 0.4, muted: true })
		})

		it('round-trips a volume written by writeVolume', () => {
			writeVolume({ level: 0.25, muted: true })

			expect(readVolume()).toEqual({ level: 0.25, muted: true })
		})

		it('keeps the level while muted', () => {
			writeVolume({ level: 0.7, muted: true })
			writeVolume({ level: readVolume().level, muted: false })

			expect(readVolume()).toEqual({ level: 0.7, muted: false })
		})

		it.each([
			'0.4',
			'{"level":1.5,"muted":false}',
			'{"level":-0.2,"muted":false}',
			'{"level":"0.5","muted":false}',
			'{"level":0.5,"muted":"yes"}',
			'{"level":0.5}',
			'{"muted":true}',
			'null',
			'[]',
			'{',
			'loud',
		])('returns full volume unmuted for invalid %s', (raw) => {
			localStorage.setItem('youtube_player_volume', raw)

			expect(readVolume()).toEqual(DEFAULT_VOLUME)
		})

		it('returns full volume unmuted when storage is unavailable', () => {
			spyOn(localStorage, 'getItem').mockImplementation(() => {
				throw new Error('storage disabled')
			})

			expect(readVolume()).toEqual(DEFAULT_VOLUME)
		})
	})

	describe('writeVolume', () => {
		it('does not throw when storage is unavailable', () => {
			spyOn(localStorage, 'setItem').mockImplementation(() => {
				throw new Error('storage disabled')
			})

			expect(() => {
				writeVolume({ level: 0.5, muted: false })
			}).not.toThrow()
		})
	})

	describe('readBandwidth', () => {
		const savedAt = 1_794_000_000_000
		const thirtyDaysMs = 30 * 24 * 60 * 60_000

		it('returns the estimate written for the connection within the last 30 days', () => {
			writeBandwidth('wifi', 42_000_000, savedAt)

			expect(readBandwidth('wifi', savedAt + thirtyDaysMs)).toBe(42_000_000)
		})

		it('forgets an estimate older than 30 days', () => {
			writeBandwidth('wifi', 42_000_000, savedAt)

			expect(readBandwidth('wifi', savedAt + thirtyDaysMs + 1)).toBeNull()
		})

		it('keeps one estimate per connection', () => {
			writeBandwidth('wifi', 42_000_000, savedAt)
			writeBandwidth('cellular', 6_000_000, savedAt + 1000)

			expect([
				readBandwidth('wifi', savedAt + 2000),
				readBandwidth('cellular', savedAt + 2000),
				readBandwidth('shared', savedAt + 2000),
			]).toEqual([42_000_000, 6_000_000, null])
		})

		it('reads an estimate saved in the single-value format as the shared one', () => {
			localStorage.setItem(
				'youtube_player_bandwidth',
				JSON.stringify({ bitsPerSecond: 42_000_000, savedAt }),
			)

			expect([readBandwidth('shared', savedAt), readBandwidth('wifi', savedAt)]).toEqual([
				42_000_000,
				null,
			])
		})

		it('keeps a single-value estimate as the shared one when another connection writes', () => {
			localStorage.setItem(
				'youtube_player_bandwidth',
				JSON.stringify({ bitsPerSecond: 42_000_000, savedAt }),
			)
			writeBandwidth('cellular', 6_000_000, savedAt)

			expect(JSON.parse(localStorage.getItem('youtube_player_bandwidth') ?? 'null')).toEqual({
				shared: { bitsPerSecond: 42_000_000, savedAt },
				cellular: { bitsPerSecond: 6_000_000, savedAt },
			})
		})

		it('keeps the valid connections when another entry is invalid', () => {
			localStorage.setItem(
				'youtube_player_bandwidth',
				JSON.stringify({
					wifi: { bitsPerSecond: 42_000_000, savedAt },
					ethernet: { bitsPerSecond: 'fast', savedAt },
				}),
			)
			writeBandwidth('cellular', 6_000_000, savedAt)

			expect(JSON.parse(localStorage.getItem('youtube_player_bandwidth') ?? 'null')).toEqual({
				wifi: { bitsPerSecond: 42_000_000, savedAt },
				cellular: { bitsPerSecond: 6_000_000, savedAt },
			})
		})

		it.each([
			'{"bitsPerSecond":0,"savedAt":1}',
			'{"bitsPerSecond":"fast"}',
			'{"wifi":{"bitsPerSecond":0,"savedAt":1}}',
			'[{"bitsPerSecond":1,"savedAt":1}]',
			'{',
		])('returns null for invalid %s', (raw) => {
			localStorage.setItem('youtube_player_bandwidth', raw)

			expect(readBandwidth('shared')).toBeNull()
		})

		it.each([0, Number.NaN, Infinity])('does not write the estimate %d', (bitsPerSecond) => {
			writeBandwidth('shared', bitsPerSecond)

			expect(localStorage.getItem('youtube_player_bandwidth')).toBeNull()
		})
	})

	describe('readDecodeLimits', () => {
		const savedAt = 1_794_000_000_000

		it('returns the caps of the last 30 days and the strikes of the last 7', () => {
			const vp9Cap = { key: 'vp9p60', height: 720, savedAt }
			const av1Strike = { key: 'av01', height: 2160, load: 'first', struckAt: savedAt }

			writeDecodeLimits({
				caps: [vp9Cap, { key: 'av01', height: 1080, savedAt: savedAt - 2000 }],
				strikes: [
					av1Strike,
					{ key: 'h264', height: 1080, load: 'first', struckAt: savedAt - 2000 },
				],
				probes: [],
			})

			expect(readDecodeLimits(savedAt + STRIKE_MAX_AGE_MS - 1000)).toEqual({
				caps: [vp9Cap, { key: 'av01', height: 1080, savedAt: savedAt - 2000 }],
				strikes: [av1Strike],
				probes: [],
			})
			expect(readDecodeLimits(savedAt + DECODE_CAP_MAX_AGE_MS - 1000)).toEqual({
				caps: [vp9Cap],
				strikes: [],
				probes: [],
			})
		})

		it('returns the probe states of capped keys, which expire with their caps', () => {
			const vp9Probe = { key: 'vp9p60', smoothMs: 60_000, failures: 1, failedAt: savedAt }

			writeDecodeLimits({
				caps: [{ key: 'vp9p60', height: 720, savedAt }],
				strikes: [],
				probes: [vp9Probe, { key: 'av01', smoothMs: 2000, failures: 0, failedAt: 0 }],
			})

			expect(readDecodeLimits(savedAt).probes).toEqual([vp9Probe])
			expect(readDecodeLimits(savedAt + DECODE_CAP_MAX_AGE_MS + 1).probes).toEqual([])
		})

		it('reads limits stored without probe states', () => {
			const vp9Cap = { key: 'vp9p60', height: 720, savedAt }
			localStorage.setItem(
				'youtube_player_decode_caps',
				JSON.stringify({ caps: [vp9Cap], strikes: [] }),
			)

			expect(readDecodeLimits(savedAt)).toEqual({ caps: [vp9Cap], strikes: [], probes: [] })
		})

		it('drops a cap or a strike dated in the future', () => {
			writeDecodeLimits({
				caps: [{ key: 'vp9p60', height: 720, savedAt: savedAt + 1000 }],
				strikes: [{ key: 'av01', height: 2160, load: 'first', struckAt: savedAt + 1000 }],
				probes: [],
			})

			expect(readDecodeLimits(savedAt)).toEqual({ caps: [], strikes: [], probes: [] })
		})

		it('returns no limits when nothing is stored', () => {
			expect(readDecodeLimits()).toEqual({ caps: [], strikes: [], probes: [] })
		})

		it.each([
			'{"caps":[{"key":"vp9","height":-1,"savedAt":1}],"strikes":[]}',
			'{"caps":[{"key":"vp9","height":0,"savedAt":1}],"strikes":[]}',
			'{"caps":[{"key":"vp9","height":143,"savedAt":1}],"strikes":[]}',
			'{"caps":[],"strikes":[],"probes":[{"key":"vp9","smoothMs":-1,"failures":0,"failedAt":0}]}',
			'{"caps":[],"strikes":[],"probes":[{"key":"vp9","smoothMs":0,"failures":0.5,"failedAt":0}]}',
			'{"caps":[],"strikes":[],"probes":{}}',
			'{"caps":{},"strikes":[]}',
			'{"strikes":[]}',
			'null',
			'"vp9"',
			'720',
			'{"caps":[{"key":"vp9","height":"720p"}],"strikes":[]}',
			'{"caps":[],"strikes":[{"key":"vp9","height":720,"struckAt":1}]}',
			'[{"key":"vp9","height":720,"savedAt":1}]',
			'{',
		])('returns no limits for invalid %s', (raw) => {
			localStorage.setItem('youtube_player_decode_caps', raw)

			expect(readDecodeLimits()).toEqual({ caps: [], strikes: [], probes: [] })
		})
	})
})

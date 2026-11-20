import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { AIRPLAY_MAX_TTL_SECONDS, type AirplayClaims } from '#/server/auth/airplay-urls'
import { airplayUrls } from '#/server/auth/token-service'

import { airplayMaster, airplayPath, upstreamExpiry } from './airplay-master'

const VIDEO = 'DLOQOUWmRpI'

const NOW_SEC = 1_791_660_000

const NOW = NOW_SEC * 1000 + 999

const MASTER = 'https://manifest.googlevideo.com/api/manifest/hls_variant/'

describe('airplay-master', () => {
	describe('upstreamExpiry', () => {
		it('parses the path expiry', () => {
			expect(upstreamExpiry(new URL(`${MASTER}expire/1791671074/`))).toBe(1_791_671_074)
		})

		it('falls back to the query expiry', () => {
			expect(upstreamExpiry(new URL(`${MASTER}?expire=1791671074`))).toBe(1_791_671_074)
		})

		it('prefers the path over the query expiry', () => {
			expect(upstreamExpiry(new URL(`${MASTER}expire/1791671074/?expire=1`))).toBe(1_791_671_074)
		})

		it('returns null without a valid expiry', () => {
			for (const suffix of ['', '?expire=', '?expire=invalid', '?expire=1.5']) {
				expect(upstreamExpiry(new URL(`${MASTER}${suffix}`))).toBeNull()
			}
		})
	})

	describe('airplayMaster', () => {
		beforeEach(() => {
			spyOn(Date, 'now').mockReturnValue(NOW)
		})

		afterEach(() => {
			spyOn(Date, 'now').mockRestore()
		})

		it('clamps later upstream expiries to six hours', () => {
			const exp = NOW_SEC + AIRPLAY_MAX_TTL_SECONDS
			const upstreamUrl = `${MASTER}expire/${exp + 3600}/?opaque=%2F&ip=127.0.0.1`
			const playback = airplayMaster(VIDEO, upstreamUrl)
			expect(playback?.url.startsWith(`/player/${VIDEO}/airplay/${exp}/`)).toBe(true)
			expect(playback?.url.endsWith(`/master.m3u8?u=${encodeURIComponent(upstreamUrl)}`)).toBe(true)
			const url = new URL(playback?.url ?? '', 'https://sousvide.example')
			const signature = url.pathname.split('/')[5] ?? ''
			expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/u)
			expect(url.searchParams.get('u')).toBe(upstreamUrl)
			expect(
				airplayUrls.verify(
					{ videoId: VIDEO, exp, name: 'master.m3u8', upstream: upstreamUrl },
					signature,
				),
			).toBe(true)
		})

		it('uses an earlier upstream expiry', () => {
			const exp = NOW_SEC + 60
			const playback = airplayMaster(VIDEO, `${MASTER}expire/${exp}/`, NOW)
			expect(playback?.url.startsWith(`/player/${VIDEO}/airplay/${exp}/`)).toBe(true)
		})

		it('uses the query expiry when the path has none', () => {
			const exp = NOW_SEC + 60
			const playback = airplayMaster(VIDEO, `${MASTER}?expire=${exp}`)
			expect(playback?.url.startsWith(`/player/${VIDEO}/airplay/${exp}/`)).toBe(true)
		})

		it('defaults to six hours without an upstream expiry', () => {
			const playback = airplayMaster(VIDEO, MASTER)
			expect(
				playback?.url.startsWith(`/player/${VIDEO}/airplay/${NOW_SEC + AIRPLAY_MAX_TTL_SECONDS}/`),
			).toBe(true)
		})

		it('returns null for expiries at or before the current second', () => {
			for (const exp of [NOW_SEC - 1, NOW_SEC]) {
				expect(airplayMaster(VIDEO, `${MASTER}expire/${exp}/`)).toBeNull()
			}
		})
	})

	describe('airplayPath', () => {
		it('encodes the exact upstream URL as one query parameter', () => {
			const upstream =
				'https://rr4---sn-xxxx.googlevideo.com/videoplayback/file/seg.ts?token=a%2Fb&range=0-9'

			const claims: AirplayClaims = { videoId: VIDEO, exp: NOW_SEC, name: 'seg.ts', upstream }
			const path = airplayPath(claims, 's'.repeat(43))

			expect(path).toBe(
				`/player/${VIDEO}/airplay/${NOW_SEC}/${'s'.repeat(43)}/seg.ts?u=${encodeURIComponent(upstream)}`,
			)
			expect(new URL(path, 'https://sousvide.example').searchParams.get('u')).toBe(upstream)
		})
	})
})

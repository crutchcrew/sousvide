import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { airplayPath } from '#/server/airplay-master'
import type { AirplayClaims } from '#/server/auth/airplay-urls'

import { HlsRewriteError, rewritePlaylist, type RewriteOptions } from './hls-rewrite'

const NOW = 1_791_660_000

const EXP = NOW + 3600

const MEDIA = 'https://rr4---sn-xxxx.googlevideo.com/videoplayback'

const MANIFEST = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/'

const SIGNATURE = 's'.repeat(43)

function options(kind: 'master' | 'media' = 'media'): RewriteOptions {
	return {
		videoId: 'DLOQOUWmRpI',
		exp: EXP,
		playlistUrl: new URL(MANIFEST),
		kind,
		sign: () => SIGNATURE,
	}
}

describe('HLS rewrite regressions', () => {
	beforeEach(() => {
		spyOn(Date, 'now').mockReturnValue(NOW * 1000 + 999)
	})

	afterEach(() => {
		spyOn(Date, 'now').mockRestore()
	})

	describe('URI attribute boundaries', () => {
		it('keeps X-URI intact and signs the real URI after it', () => {
			const sign = mock((_claims: AirplayClaims) => SIGNATURE)
			const settings = { ...options(), sign }
			const fixture = `#EXT-X-KEY:X-URI="${MEDIA}/decoy",URI="${MEDIA}/key"`
			const output = rewritePlaylist(fixture, settings)

			const claims = {
				videoId: settings.videoId,
				exp: EXP,
				name: 'seg.bin',
				upstream: `${MEDIA}/key`,
			} satisfies AirplayClaims

			expect(output).toBe(
				`#EXT-X-KEY:X-URI="${MEDIA}/decoy",URI="${airplayPath(claims, SIGNATURE)}"`,
			)
			expect(sign).toHaveBeenCalledTimes(1)
			expect(sign).toHaveBeenCalledWith(claims)
		})

		it('does not interpret commas or URI text inside a quoted value as attributes', () => {
			const fixture = `#EXT-X-KEY:X-INFO="text,URI=decoy",URI="${MEDIA}/key"`
			const output = rewritePlaylist(fixture, options())
			expect(output).toContain('X-INFO="text,URI=decoy",URI="/player/')
		})

		it('rejects an evil real URI preceded by an allowed X-URI', () => {
			expect(() =>
				rewritePlaylist(`#EXT-X-KEY:X-URI="${MEDIA}",URI="https://evil/key"`, options()),
			).toThrow(HlsRewriteError)
		})

		it.each([
			`URI="${MEDIA}/first",URI="${MEDIA}/second"`,
			`URI="${MEDIA}/first",METHOD=AES-128,URI="https://evil/key"`,
			`X-URI="${MEDIA}",URI="${MEDIA}/first",URI="${MEDIA}/second"`,
			`URI=${MEDIA}/unquoted`,
			`URI="${MEDIA}/unterminated`,
		])('rejects duplicate or malformed URI attributes: %s', (attributes) => {
			expect(() => rewritePlaylist(`#EXT-X-KEY:${attributes}`, options())).toThrow(HlsRewriteError)
		})
	})

	describe('child expiry', () => {
		it.each([`${MEDIA}/expire/${NOW + 60}/file/seg.ts`, `${MEDIA}/file/seg.ts?expire=${NOW + 60}`])(
			'signs segments with their earlier upstream expiry: %s',
			(upstream) => {
				const sign = mock((_claims: AirplayClaims) => SIGNATURE)
				const output = rewritePlaylist(upstream, { ...options(), sign })
				expect(sign.mock.calls[0]?.[0].exp).toBe(NOW + 60)
				expect(output).toContain(`/airplay/${NOW + 60}/`)
			},
		)

		it('clamps playlist URI attributes and variant lines independently', () => {
			const sign = mock((_claims: AirplayClaims) => SIGNATURE)
			const fixture = `#EXT-X-MEDIA:URI="${MANIFEST}expire/${NOW + 60}/audio"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${MANIFEST}?expire=${NOW + 120}`
			rewritePlaylist(fixture, { ...options('master'), sign })
			expect(sign.mock.calls.map(([claims]) => claims.exp)).toEqual([NOW + 60, NOW + 120])
		})

		it.each([`${MEDIA}/expire/${EXP + 60}/file/seg.ts`, `${MEDIA}/file/seg.ts`])(
			'keeps the parent cap when child expiry is later or absent: %s',
			(upstream) => {
				const sign = mock((_claims: AirplayClaims) => SIGNATURE)
				rewritePlaylist(upstream, { ...options(), sign })
				expect(sign.mock.calls[0]?.[0].exp).toBe(EXP)
			},
		)

		it.each([NOW - 1, NOW])('rejects already-expired children at %s without signing', (expiry) => {
			const sign = mock((_claims: AirplayClaims) => SIGNATURE)
			const settings = { ...options(), sign }
			const upstream = `${MEDIA}/expire/${expiry}/file/seg.ts`
			expect(() => rewritePlaylist(upstream, settings)).toThrow(HlsRewriteError)
			expect(() => rewritePlaylist(`#EXT-X-MAP:URI="${upstream}"`, settings)).toThrow(
				HlsRewriteError,
			)
			expect(() =>
				rewritePlaylist(`#EXT-X-STREAM-INF:BANDWIDTH=1\n${MANIFEST}?expire=${expiry}`, {
					...settings,
					kind: 'master',
				}),
			).toThrow(HlsRewriteError)
			expect(sign).not.toHaveBeenCalled()
		})
	})
})

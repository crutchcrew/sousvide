import { CryptoHasher } from 'bun'
import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { AIRPLAY_MAX_TTL_SECONDS, createAirplayUrls, type AirplayClaims } from './airplay-urls'

const SECRET = 'a'.repeat(32)

const OTHER_SECRET = 'b'.repeat(32)

const START = Date.UTC(2026, 5, 1)

const CLAIMS: AirplayClaims = {
	videoId: 'DLOQOUWmRpI',
	exp: Math.floor(START / 1000) + AIRPLAY_MAX_TTL_SECONDS,
	name: 'master.m3u8',
	upstream: 'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1780293600/',
}

describe('airplay URLs', () => {
	let clock: Mock<typeof Date.now>

	beforeEach(() => {
		clock = spyOn(Date, 'now').mockReturnValue(START)
	})

	afterEach(() => {
		clock.mockRestore()
	})

	it('signs claims that verify, including at the 6 hour cap', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const signature = urls.sign(CLAIMS)
		expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/u)
		expect(urls.verify(CLAIMS, signature)).toBe(true)
	})

	it('verifies with every secret but signs with the first', async () => {
		const old = await createAirplayUrls({ secrets: [SECRET] })
		const rotated = await createAirplayUrls({ secrets: [OTHER_SECRET, SECRET] })
		const oldSignature = old.sign(CLAIMS)
		expect(rotated.verify(CLAIMS, oldSignature)).toBe(true)
		const newSignature = rotated.sign(CLAIMS)
		expect(old.verify(CLAIMS, newSignature)).toBe(false)
		const dropped = await createAirplayUrls({ secrets: [OTHER_SECRET] })
		expect(dropped.verify(CLAIMS, oldSignature)).toBe(false)
		expect(dropped.verify(CLAIMS, newSignature)).toBe(true)
	})

	it('rejects changes to every signed claim', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const signature = urls.sign(CLAIMS)

		const changes: AirplayClaims[] = [
			{ ...CLAIMS, videoId: 'aaaaaaaaaaa' },
			{ ...CLAIMS, exp: CLAIMS.exp - 1 },
			{ ...CLAIMS, name: 'media.m3u8' },
			{ ...CLAIMS, upstream: `${CLAIMS.upstream}?different=1` },
		]

		for (const claims of changes) {
			expect(urls.verify(claims, signature)).toBe(false)
		}
	})

	it('rejects a changed signature character', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const signature = urls.sign(CLAIMS)
		const flipped = signature.startsWith('A') ? `B${signature.slice(1)}` : `A${signature.slice(1)}`
		expect(urls.verify(CLAIMS, flipped)).toBe(false)
	})

	it('expires at the expiry second', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const signature = urls.sign(CLAIMS)
		clock.mockReturnValue(CLAIMS.exp * 1000 - 1)
		expect(urls.verify(CLAIMS, signature)).toBe(true)
		clock.mockReturnValue(CLAIMS.exp * 1000)
		expect(urls.verify(CLAIMS, signature)).toBe(false)
		clock.mockReturnValue(CLAIMS.exp * 1000 + 1000)
		expect(urls.verify(CLAIMS, signature)).toBe(false)
	})

	it('rejects an expiry beyond the cap even with a valid signature', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const claims = { ...CLAIMS, exp: CLAIMS.exp + 1 }
		expect(urls.verify(claims, urls.sign(claims))).toBe(false)
	})

	it('rejects malformed signatures, including 42 characters', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const signature = urls.sign(CLAIMS)

		for (const bad of ['', signature.slice(1), `${signature}x`, `!${signature.slice(1)}`]) {
			expect(urls.verify(CLAIMS, bad)).toBe(false)
		}
	})

	it('does not sign with the raw secret (HKDF key separation)', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET] })
		const { videoId, exp, name, upstream } = CLAIMS

		const signature = new CryptoHasher('sha256', SECRET)
			.update(`v1|${videoId}|${exp}|${name}|${upstream}`)
			.digest('base64url')

		expect(urls.verify(CLAIMS, signature)).toBe(false)
	})

	it('uses the supplied clock', async () => {
		const urls = await createAirplayUrls({ secrets: [SECRET], now: () => CLAIMS.exp * 1000 })
		expect(urls.verify(CLAIMS, urls.sign(CLAIMS))).toBe(false)
	})

	it('requires at least one secret', async () => {
		let failure: Error | null = null

		try {
			await createAirplayUrls({ secrets: [] })
		} catch (error) {
			if (error instanceof Error) {
				failure = error
			}
		}

		expect(failure).toBeInstanceOf(Error)
	})
})

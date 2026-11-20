import { describe, expect, it } from 'bun:test'

import { verificationUrls } from './pairing-access'

describe('pairing-access', () => {
	describe('verificationUrls', () => {
		it('points at the public origin behind a proxy', () => {
			const request = new Request('http://127.0.0.1:4321/api/auth/pairings', { method: 'POST' })

			expect(verificationUrls(request, 'KDBW-TXRM', 'https://sousvide.example/')).toEqual({
				verificationUrl: 'https://sousvide.example/pair',
				verificationUrlComplete: 'https://sousvide.example/pair?code=KDBW-TXRM',
			})
		})

		it('uses the request’s own origin when none is configured', () => {
			const request = new Request('http://localhost:7676/api/auth/pairings', { method: 'POST' })

			expect(verificationUrls(request, 'KDBW-TXRM', null)).toEqual({
				verificationUrl: 'http://localhost:7676/pair',
				verificationUrlComplete: 'http://localhost:7676/pair?code=KDBW-TXRM',
			})
		})
	})
})

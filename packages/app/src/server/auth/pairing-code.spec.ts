import { describe, expect, it } from 'bun:test'

import {
	foreignPairCodeRedirect,
	formatUserCode,
	normalizeUserCode,
	randomUserCode,
} from './pairing-code'

describe('pairing-code', () => {
	describe('normalizeUserCode', () => {
		it.each(['KDBW-TXRM', 'kdbw-txrm', 'KDBWTXRM', ' kdbw txrm ', 'Kdbw-Txrm'])(
			'reads %p as KDBWTXRM',
			(input) => {
				expect(normalizeUserCode(input)).toBe('KDBWTXRM')
			},
		)

		it.each(['', 'KDBW-TXR', 'KDBW-TXRMB', 'KDBW-TXRA', 'KDBW-TXR1', 'KDBW_TXRM'])(
			'rejects %p',
			(input) => {
				expect(normalizeUserCode(input)).toBeNull()
			},
		)
	})

	describe('formatUserCode', () => {
		it('puts a dash in the middle', () => {
			expect(formatUserCode('KDBWTXRM')).toBe('KDBW-TXRM')
		})
	})

	describe('randomUserCode', () => {
		it('draws 8 letters that read back as a code, using every letter of the alphabet', () => {
			const codes = Array.from({ length: 200 }, () => randomUserCode())

			expect(codes.every((code) => normalizeUserCode(code) === code)).toBe(true)
			expect(new Set(codes.join('')).size).toBe(20)
		})
	})

	describe('foreignPairCodeRedirect', () => {
		it.each([
			['/pair?code=KDBW-TXRM', '/pair', '/pair'],
			['/pair/?code=KDBW-TXRM', '/pair', '/pair'],
			['/%70air?%63ode=KDBW-TXRM', '/pair', '/pair'],
			['/pair.html?x=1&code=KDBW-TXRM', '/pair', '/pair'],
			['/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM', '/signin', '/signin?next=%2Fpair'],
			['/signup?next=%2F%2570air%3F%2563ode%3DKDBW-TXRM', '/signup', '/signup?next=%2Fpair'],
			[
				'/signin?next=%2Fsignin%3Fnext%3D%252Fpair%253Fcode%253DKDBW-TXRM',
				'/signin',
				'/signin?next=%2Fpair',
			],
			['/welcome?next=%2Fpair%3Fx%3D%25zz%26code%3DKDBW-TXRM', '/welcome', '/welcome?next=%2Fpair'],
			['//evil.example/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM', '/404', '/'],
		])('sends a cross-site visit to %s, matched as %s, to %s', (path, routePattern, location) => {
			const url = new URL(`http://localhost${path}`)
			const request = new Request(url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
			const response = foreignPairCodeRedirect({ request, url, routePattern })

			expect([response?.status, response?.headers.get('Location')]).toEqual([302, location])
		})

		it.each([
			['/pair?code=KDBW-TXRM', 'none', '/pair'],
			['/pair?code=KDBW-TXRM', 'same-origin', '/pair'],
			['/pair', 'cross-site', '/pair'],
			['/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM', 'none', '/signin'],
			['/signin?next=%2Fpair', 'cross-site', '/signin'],
			['/signin?next=%2Fwatch%3Fv%3Dabcdefghijk%26list%3DPLcode', 'cross-site', '/signin'],
			['/results?search_query=promo+code%3D5', 'cross-site', '/results'],
			['/signin?next=%2Fresults%3Fsearch_query%3Da%2526code%253D5', 'cross-site', '/signin'],
			['/watch?v=abcdefghijk&code=x', 'cross-site', '/watch'],
		])('leaves %s with Sec-Fetch-Site: %s alone', (path, site, routePattern) => {
			const url = new URL(`http://localhost${path}`)
			const request = new Request(url, { headers: { 'Sec-Fetch-Site': site } })

			expect(foreignPairCodeRedirect({ request, url, routePattern })).toBeNull()
		})

		it('treats a next nested deeper than this site ever nests one as carrying a code', () => {
			const nested = Array.from({ length: 6 }).reduce<string>(
				(inner) => `/signin?next=${encodeURIComponent(inner)}`,
				'/watch',
			)

			const url = new URL(`http://localhost${nested}`)
			const request = new Request(url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
			const response = foreignPairCodeRedirect({ request, url, routePattern: '/signin' })

			expect(response?.headers.get('Location')).toBe('/signin?next=%2Fpair')
		})

		it('leaves a post alone, which the CSRF check refuses from another site', () => {
			const url = new URL('http://localhost/pair?code=KDBW-TXRM')

			const request = new Request(url, {
				method: 'POST',
				headers: { 'Sec-Fetch-Site': 'cross-site' },
			})

			expect(foreignPairCodeRedirect({ request, url, routePattern: '/pair' })).toBeNull()
		})
	})
})

import { describe, expect, it } from 'bun:test'

import { parseInvitation, pastedInvitationText, type Invitation } from './invitation-code'

const legacyToken = 'AbCdEfGhIjKlMnOpQrSt-_'

describe('invitation code', () => {
	describe('parseInvitation', () => {
		describe('six-letter codes', () => {
			it.each([
				['abcdef', 'ABCDEF'],
				['ABCDEF', 'ABCDEF'],
				['  abc def ', 'ABCDEF'],
				['ab-cd ef', 'ABCDEF'],
				['AbC-dEf', 'ABCDEF'],
			])('reads %j as %s, folding case and dropping spaces and hyphens', (input, code) => {
				expect(parseInvitation(input)).toEqual({ kind: 'short', code })
			})

			it.each([
				'',
				'   ',
				'abcde',
				'abcdefg',
				'abc1ef',
				'abc_ef',
				'abc.ef',
				'ab\ncd ef!',
				'ÄBCDEF',
			])('rejects %j', (input) => {
				expect(parseInvitation(input)).toBeNull()
			})
		})

		describe('legacy tokens', () => {
			it('recognises 22 base64url characters exactly as given, keeping case, hyphens and underscores', () => {
				expect(parseInvitation(legacyToken)).toEqual({ kind: 'legacy', token: legacyToken })
				expect(parseInvitation(` ${legacyToken}\n`)).toEqual({ kind: 'legacy', token: legacyToken })
			})

			it('is recognised before any case folding or separator removal', () => {
				const lettersOnly = 'abcdefghijklmnopqrstuv'

				expect(parseInvitation(lettersOnly)).toEqual({ kind: 'legacy', token: lettersOnly })
				expect(parseInvitation('AB-CDE-FGHIJKLMNOPQRST')).toEqual({
					kind: 'legacy',
					token: 'AB-CDE-FGHIJKLMNOPQRST',
				})
			})

			it('never reads the first six characters of a longer or shorter string as a code', () => {
				expect(parseInvitation(`${legacyToken}x`)).toBeNull()
				expect(parseInvitation(legacyToken.slice(0, 21))).toBeNull()
				expect(parseInvitation('ABCDEFGHIJKLMNOPQRSTUVW')).toBeNull()
				expect(parseInvitation('ABCDEF GHIJKLMNOPQRSTUV!')).toBeNull()
			})
		})

		describe('links', () => {
			const links: [string, Invitation][] = [
				['https://sousvide.example/signup?invitation=abcdef', { kind: 'short', code: 'ABCDEF' }],
				[
					'http://localhost:7676/signup?invite=ab-cd-ef&next=%2F',
					{ kind: 'short', code: 'ABCDEF' },
				],
				[
					`https://sousvide.example/signup?invitation=${legacyToken}`,
					{ kind: 'legacy', token: legacyToken },
				],
				[
					`https://sousvide.example/signup?invite=${legacyToken}`,
					{ kind: 'legacy', token: legacyToken },
				],
			]

			it.each(links)('reads the code from %s', (link, invitation) => {
				expect(parseInvitation(link)).toEqual(invitation)
			})

			it('prefers invitation over the older invite parameter', () => {
				expect(parseInvitation('https://x.example/signup?invite=zzzzzz&invitation=abcdef')).toEqual(
					{
						kind: 'short',
						code: 'ABCDEF',
					},
				)
			})

			it.each([
				'https://sousvide.example/signup',
				'https://sousvide.example/signup?invitation=',
				'https://sousvide.example/signup?invitation=abcde',
				'ftp://sousvide.example/signup?invitation=abcdef',
				'data:text/plain,abcdef',
			])('rejects %s', (link) => {
				expect(parseInvitation(link)).toBeNull()
			})

			it('rejects input too long to be a code or a link', () => {
				expect(
					parseInvitation(`https://x.example/?invitation=abcdef&pad=${'a'.repeat(3000)}`),
				).toBeNull()
			})
		})
	})

	describe('pastedInvitationText', () => {
		it('returns the code inside a link, or the text with spaces and hyphens dropped', () => {
			expect(pastedInvitationText('https://x.example/signup?invitation=ab-c')).toBe('abc')
			expect(pastedInvitationText(' ab cd-ef ')).toBe('abcdef')
			expect(pastedInvitationText('https://x.example/signup')).toBe('')
		})
	})
})

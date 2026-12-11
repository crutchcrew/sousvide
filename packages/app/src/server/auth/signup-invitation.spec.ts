import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	spyOn,
	type Mock,
} from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { eq, inArray } from 'drizzle-orm'

import { cookiesStub } from '#tests/setup/astro'

import { INVITATION_ALPHABET, parseInvitation } from '../../lib/invitation-code'
import * as auth from '../auth'
import { db } from '../db'
import { invitesTable } from '../db/schema/users'
import { inviteHashes, inviteKeys, legacyInviteHash } from '../invites'
import { submitSignUpForm, type SignUpRender } from './signup-form'

const suffix = crypto.randomUUID().replaceAll('-', '').toUpperCase()

function codeFrom(start: number): string {
	return Array.from(
		suffix.slice(start, start + 6),
		(char) => INVITATION_ALPHABET[Number.parseInt(char, 16) % INVITATION_ALPHABET.length],
	).join('')
}

const validCode = codeFrom(0)

const usedCode = codeFrom(6)

const expiredCode = codeFrom(12)

const unknownCode = 'QQQQQQ'

const legacyToken = `Leg${suffix.slice(0, 19)}`

/** What the page renders for a posted form: these specs never create an account, so nothing redirects. */
async function post(fields: Record<string, string>, address: string): Promise<SignUpRender> {
	const request = new Request('http://localhost/signup', {
		method: 'POST',
		body: new URLSearchParams(fields),
	})

	const result = await submitSignUpForm({ request, cookies: cookiesStub(), clientAddress: address })

	if ('redirect' in result) {
		throw new Error(`Unexpected redirect to ${result.redirect}`)
	}

	return result.render
}

async function ask(code: string, address: string): Promise<SignUpRender> {
	const render = await post({ intent: 'invitation', code, next: '/watch?v=abc' }, address)

	return render
}

async function statusOf(code: string, address: string): Promise<number> {
	const { status } = await ask(code, address)

	return status
}

describe('submitSignUpForm with the invitation intent', () => {
	let now = 5_000_000_000
	let clock: Mock<typeof Date.now>
	let state: Mock<typeof auth.registrationState>
	const codeHashes: string[] = []

	beforeAll(async () => {
		/* Row expiry uses the real clock, so read it before the limiter's clock is replaced. */
		const realNow = Date.now()
		clock = spyOn(Date, 'now').mockImplementation(() => now)
		const keys = await inviteKeys()
		const future = new Date(realNow + 24 * 3_600_000)

		const shortRows = [
			{ code: validCode, expiresAt: future, usedAt: null },
			{ code: usedCode, expiresAt: future, usedAt: new Date(realNow) },
			{ code: expiredCode, expiresAt: new Date(realNow - 1000), usedAt: null },
		].map(({ code, expiresAt, usedAt }) => {
			const invitation = parseInvitation(code)

			if (invitation === null) {
				throw new Error(`${code} is not a code`)
			}

			return { codeHash: inviteHashes(invitation, keys)[0], expiresAt, usedAt }
		})

		const rows = [
			...shortRows,
			{ codeHash: legacyInviteHash(legacyToken), expiresAt: future, usedAt: null },
		]

		codeHashes.push(...rows.map(({ codeHash }) => codeHash))
		db.insert(invitesTable).values(rows).run()
	})

	afterAll(() => {
		clock.mockRestore()
		db.delete(invitesTable).where(inArray(invitesTable.codeHash, codeHashes)).run()
	})

	beforeEach(() => {
		/*
		 * Every test starts with refilled buckets, but only the ones this spec alone spends: the fake
		 * clock is decades behind the real one, so a bucket another spec spent on the real clock never
		 * refills here. The limiter is process-wide, so these addresses must stay unique to this spec.
		 */
		now += 4 * 3_600_000
		state = spyOn(auth, 'registrationState').mockReturnValue('invite')
	})

	afterEach(() => {
		state.mockRestore()
	})

	describe('answers', () => {
		it('opens the registration form for a good code in any accepted form, without spending it', async () => {
			const address = '198.51.100.10'
			const hyphenated = `${validCode.slice(0, 3)}-${validCode.slice(3)}`

			for (const code of [validCode, validCode.toLowerCase(), hyphenated]) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				expect(await ask(code, address)).toEqual({
					status: 200,
					phase: 'register',
					invitation: code,
					error: null,
					username: '',
					next: '/watch?v=abc',
				})
			}

			const [hash] = inviteHashes({ kind: 'short', code: validCode }, await inviteKeys())
			const row = db.select().from(invitesTable).where(eq(invitesTable.codeHash, hash)).get()

			expect(row).toMatchObject({ usedAt: null, usedBy: null })
		})

		it('accepts a legacy token, also inside a link, and checks it case-sensitively', async () => {
			const address = '198.51.100.11'
			const link = `https://x.example/signup?invite=${legacyToken}`

			expect(await statusOf(legacyToken, address)).toBe(200)
			expect(await statusOf(link, address)).toBe(200)
			expect(await statusOf(legacyToken.toLowerCase(), address)).toBe(422)
		})

		it('gives invalid, unknown, used, expired, malformed and oversized input the same answer', async () => {
			const inputs = [
				unknownCode,
				usedCode,
				expiredCode,
				'abc',
				`${validCode}Z`,
				`${legacyToken}x`,
				'',
				`https://x.example/signup?invite=${legacyToken}&pad=${'x'.repeat(2048)}`,
			]

			// One address each, so the answers are compared and not the limiter.
			const renders = await Promise.all(
				inputs.map(async (input, index) => {
					const render = await ask(input, `198.51.100.${100 + index}`)

					return JSON.stringify(render)
				}),
			)

			expect(new Set(renders).size).toBe(1)
			expect(JSON.parse(renders[0])).toEqual({
				status: 422,
				phase: 'gate',
				invitation: '',
				error: 'INVITE_INVALID',
				username: '',
				next: '/watch?v=abc',
			})
		})

		it.each(['open', 'closed', 'first'] as const)(
			'checks no code when registration is %s: the post is a registration, which needs a username',
			async (mode) => {
				state.mockReturnValue(mode)

				const render = await ask(validCode, '198.51.100.14')

				expect(render).toMatchObject({ status: 422, phase: 'register', invitation: '' })
			},
		)
	})

	describe('rate limits', () => {
		it('allows 5 tries per address, then answers 429 with the wait, and recovers', async () => {
			const address = '198.51.100.20'

			for (let attempt = 0; attempt < 5; attempt += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				expect(await statusOf(unknownCode, address)).toBe(422)
			}

			const limited = await ask(validCode, address)

			expect(limited).toMatchObject({ status: 429, phase: 'gate', error: 'RATE_LIMITED' })
			expect(limited.retryAfter).toBeGreaterThan(0)
			// Another address is not affected; this one refills at 10 per hour.
			expect(await statusOf(validCode, '198.51.100.21')).toBe(200)

			now += 3_600_000
			expect(await statusOf(validCode, address)).toBe(200)
		})

		it('shares one bucket per address with invite registration', async () => {
			const address = '198.51.100.22'

			for (let attempt = 0; attempt < 3; attempt += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				await ask(unknownCode, address)
			}

			// Registration has its own limit of 3 per hour; this one takes the 4th check token.
			const registration = { intent: 'register', username: 'x', password: 'y' }
			const registered = await post({ ...registration, invitation: unknownCode }, address)

			await ask(unknownCode, address)
			const sixth = await statusOf(unknownCode, address)
			const refused = await post({ ...registration, invitation: unknownCode }, address)

			expect(registered).toMatchObject({ status: 422, phase: 'gate', error: 'INVITE_INVALID' })
			expect(sixth).toBe(429)
			expect(refused).toMatchObject({ status: 429, error: 'RATE_LIMITED' })
		})

		it('counts six-letter codes against 100 per hour for the whole instance, but not legacy tokens', async () => {
			const warning = spyOn(invariant, 'warn').mockImplementation(() => {
				/* Only the call is of interest. */
			})

			const statuses: number[] = []

			for (let index = 0; index < 101; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Each try must spend the bucket after the one before it.
				statuses.push(await statusOf(unknownCode, `192.0.2.${index + 1}`))
			}

			const logged = String(warning.mock.calls[0]?.[0])
			const limited = await ask(validCode, '192.0.2.200')
			// A 128-bit token cannot be guessed, so it still works while the short-code budget is used up.
			const legacy = await statusOf(legacyToken, '192.0.2.201')

			warning.mockRestore()

			expect(statuses.slice(0, 100).every((status) => status === 422)).toBe(true)
			expect(statuses[100]).toBe(429)
			expect(logged).not.toContain(unknownCode)
			expect(logged).not.toContain('192.0.2.')
			expect(limited.status).toBe(429)
			expect(limited.retryAfter).toBeGreaterThan(0)
			expect(legacy).toBe(200)
		})
	})
})

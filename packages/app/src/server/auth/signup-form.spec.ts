import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { eq, inArray } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import { INVITATION_ALPHABET, parseInvitation } from '../../lib/invitation-code'
import * as auth from '../auth'
import { db } from '../db'
import { invitesTable, usersTable } from '../db/schema/users'
import { inviteHashes, inviteKeys, legacyInviteHash, redeemInvite } from '../invites'
import { PasswordBusyError } from '../password-work'
import { submitSignUpForm } from './signup-form'

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12)

const username = `reg_${suffix}`

const otherUsername = `other_${suffix}`

const refusedUsername = `refused_${suffix}`

const email = `${suffix}@example.com`

const tokenSuffix = suffix.toUpperCase()

/* 22 base64url characters: the shape of every invite issued before six-letter codes. */
const legacyInvites = [1, 2, 3].map((index) => `Lg${index}${tokenSuffix}${'a'.repeat(7)}`)

const [invite, secondInvite, unspentInvite] = legacyInvites

const shortInvite = Array.from(
	tokenSuffix.slice(0, 6),
	(char) => INVITATION_ALPHABET[Number.parseInt(char, 16) % INVITATION_ALPHABET.length],
).join('')

const password = 'correct horse battery'

const farFuture = new Date('2099-01-01T00:00:00Z')

/* The stored invite state: when it was used, if it was. */
function usedAtOf(codeHash: string) {
	return db
		.select({ usedAt: invitesTable.usedAt, usedBy: invitesTable.usedBy })
		.from(invitesTable)
		.where(eq(invitesTable.codeHash, codeHash))
		.get()
}

/* Registration allows 3 per address per hour, so each test brings its own. */
async function submit(fields: Record<string, string>, address: string) {
	const request = new Request('http://localhost/signup', {
		method: 'POST',
		body: new URLSearchParams({ intent: 'register', ...fields }),
	})

	const cookies = cookiesStub()
	const result = await submitSignUpForm({ request, cookies, clientAddress: address })

	return { result, cookies: [...cookies.headers()] }
}

async function resultOf(fields: Record<string, string>, address: string) {
	const { result } = await submit(fields, address)

	return result
}

/*
 * An attempt without an invite gets exactly INVITE_INVALID, so these prove the attempt got
 * through to registration and not that it merely wasn't limited. Attempts run in order: the
 * limiter counts them.
 */
async function errorsInOrder(addresses: string[]): Promise<(string | null)[]> {
	const errors: (string | null)[] = []

	for (const address of addresses) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt must spend the bucket after the one before it.
		const result = await resultOf({ username: 'x', password: 'y' }, address)
		errors.push('render' in result ? result.render.error : null)
	}

	return errors
}

describe('submitSignUpForm', () => {
	let upstream: Mock<typeof fetch>
	let restorePasswordHashing: () => void
	const codeHashes: string[] = []
	let ownerId = ''

	beforeAll(async () => {
		/* Registration starts a Gravatar import for the email; answer it offline with "no Gravatar". */
		upstream = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
		/* These tests are not about password hashing; real argon2id on every call would dominate their runtime. */
		restorePasswordHashing = fakePasswordHashing()

		/* An instance with a user, so that sign-ups need an invite rather than being the first account. */
		const owner = await userRowFactory.transient({ db }).create({ username: `owner_${suffix}` })
		ownerId = owner.id
		const invitation = parseInvitation(shortInvite)

		if (invitation === null) {
			throw new Error('the short invite is not a code')
		}

		codeHashes.push(
			...legacyInvites.map((token) => legacyInviteHash(token)),
			...inviteHashes(invitation, await inviteKeys()),
		)
		db.insert(invitesTable)
			.values(codeHashes.map((codeHash) => ({ codeHash, expiresAt: farFuture })))
			.run()
	})

	afterAll(() => {
		upstream.mockRestore()
		restorePasswordHashing()
		db.delete(usersTable)
			.where(inArray(usersTable.username, [username, otherUsername, `owner_${suffix}`]))
			.run()
		db.delete(invitesTable).where(inArray(invitesTable.codeHash, codeHashes)).run()
	})

	describe('a registration', () => {
		it('creates the account with both profile fields, signs it in and redirects to the welcome flow', async () => {
			const { result, cookies } = await submit(
				{
					username,
					password,
					repeatPassword: password,
					displayName: ' José  Smith ',
					email: email.toUpperCase(),
					invitation: invite,
				},
				'198.51.100.231',
			)

			const [requested] = upstream.mock.calls.at(-1) ?? []

			expect(result).toEqual({ redirect: '/welcome' })
			expect(cookies).toHaveLength(2)
			expect(requested instanceof URL ? requested.href : '').toStartWith(
				'https://gravatar.com/avatar/',
			)
			expect(
				db.select().from(usersTable).where(eq(usersTable.username, username)).get(),
			).toMatchObject({ displayName: 'José Smith', email })
		})

		it('registers with a six-letter code typed in lower case, and keeps the page the visitor was headed to', async () => {
			const result = await resultOf(
				{
					username: otherUsername,
					password,
					repeatPassword: password,
					invitation: shortInvite.toLowerCase(),
					next: '/watch?v=abc',
				},
				'198.51.100.233',
			)

			const [shortHash] = inviteHashes({ kind: 'short', code: shortInvite }, await inviteKeys())

			expect(result).toEqual({ redirect: '/welcome?next=%2Fwatch%3Fv%3Dabc' })
			expect(usedAtOf(shortHash)?.usedBy).not.toBeNull()
		})
	})

	describe('a refused registration', () => {
		// The limiter is process-wide, so each posts from an address of its own that no other spec uses.
		it.each([
			[
				'a repeat that differs',
				{ repeatPassword: 'correct horse batterz' },
				['PASSWORDS_DO_NOT_MATCH', '198.51.100.234'],
			],
			['an email that is taken', { email }, ['EMAIL_IS_ALREADY_TAKEN', '198.51.100.235']],
			['an invalid email', { email: 'invalid' }, ['INVALID_EMAIL', '198.51.100.236']],
		] as const)(
			'renders the form again for %s: no session, no password, the invitation unspent',
			async (_name, wrong, [error, address]) => {
				const { result, cookies } = await submit(
					{
						username: refusedUsername,
						password,
						repeatPassword: password,
						invitation: unspentInvite,
						next: '/watch?v=abc',
						...wrong,
					},
					address,
				)

				expect(result).toEqual({
					render: {
						status: 422,
						phase: 'register',
						invitation: unspentInvite,
						error,
						username: refusedUsername,
						next: '/watch?v=abc',
					},
				})
				expect(JSON.stringify(result)).not.toContain(password)
				expect(cookies).toEqual([])
				expect(usedAtOf(legacyInviteHash(unspentInvite))?.usedAt).toBeNull()
			},
		)

		it('sends an invite that was used since the gate checked it back to the gate, whatever else is wrong', async () => {
			const address = '198.51.100.232'
			const spent = `Lg9${tokenSuffix}${'d'.repeat(7)}`
			const spentHash = legacyInviteHash(spent)
			codeHashes.push(spentHash)
			db.insert(invitesTable).values({ codeHash: spentHash, expiresAt: farFuture }).run()
			redeemInvite([spentHash], ownerId, db)

			const malformed = await resultOf({ username: 'x', password: 'y', invitation: spent }, address)
			const wellFormed = await resultOf({ username, password, invitation: spent }, address)
			const gate = { status: 422, phase: 'gate', invitation: '', error: 'INVITE_INVALID' }

			expect(malformed).toMatchObject({ render: gate })
			expect(wellFormed).toMatchObject({ render: gate })
		})

		it('answers 413 for a form over 16 KiB, without reading a code out of it', async () => {
			const result = await resultOf(
				{ username: 'x'.repeat(17 * 1024), password: 'y', invitation: secondInvite },
				'198.51.100.243',
			)

			expect(result).toEqual({
				render: {
					status: 413,
					phase: 'gate',
					invitation: '',
					error: 'BODY_TOO_LARGE',
					username: '',
					next: null,
				},
			})
			expect(usedAtOf(legacyInviteHash(secondInvite))?.usedAt).toBeNull()
		})

		it('answers 503 SERVER_BUSY with the wait when the password queue is full', async () => {
			const busy = spyOn(auth, 'register').mockRejectedValue(new PasswordBusyError())

			const result = await resultOf(
				{ username: 'busy_form', password, next: '/watch?v=abc' },
				'198.51.100.237',
			)

			busy.mockRestore()

			expect(result).toMatchObject({
				render: { status: 503, error: 'SERVER_BUSY', retryAfter: 2, next: '/watch?v=abc' },
			})
		})
	})

	describe('the registration limit', () => {
		let now = 1_000_000
		let clock: Mock<typeof Date.now>

		beforeAll(() => {
			clock = spyOn(Date, 'now').mockImplementation(() => now)
		})

		afterAll(() => {
			clock.mockRestore()
		})

		it('allows 3 per hour per IP, then answers 429 with the wait, then recovers', async () => {
			const allowed = await errorsInOrder(['203.0.113.1', '203.0.113.1', '203.0.113.1'])
			const limited = await resultOf({ username: 'x', password: 'y' }, '203.0.113.1')
			const [otherIp] = await errorsInOrder(['203.0.113.2'])

			now += 1_200_000
			const [recovered] = await errorsInOrder(['203.0.113.1'])

			expect(allowed).toEqual(['INVITE_INVALID', 'INVITE_INVALID', 'INVITE_INVALID'])
			expect(limited).toMatchObject({
				render: { status: 429, phase: 'register', error: 'RATE_LIMITED' },
			})
			expect('render' in limited ? limited.render.retryAfter : 0).toBeGreaterThan(0)
			expect([otherIp, recovered]).toEqual(['INVITE_INVALID', 'INVITE_INVALID'])
		})

		it('limits IPv6 per /64: rotating inside it is blocked, another /64 is not', async () => {
			await errorsInOrder(['2001:db8::1', '2001:db8::1', '2001:db8::1'])

			const errors = await errorsInOrder(['2001:db8::2', '2001:db8:0:1::1'])

			expect(errors).toEqual(['RATE_LIMITED', 'INVITE_INVALID'])
		})
	})
})

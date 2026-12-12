/*
 * `api:account` on an invite-only instance (the `invite` profile, `lib/script.ts`): app
 * registrations with valid, invalid, used and expired invitations (22-character tokens and
 * six-letter codes, typed loosely or as a link), and the limit buckets an invite registration
 * spends: `register` per address, then the invitation gate's `invitation` per address,
 * `invitation48` per IPv6 /48 and the instance's six-letter-code budget. The gate on `/signup`
 * (Bun's) spends the same buckets, so it drains them for the registrations that follow, and the
 * databases show which invites were redeemed.
 *
 * Every step names its client address (`X-Forwarded-For`, trusted from the loopback in this
 * profile), so each test starts with buckets of its own.
 */
import { CryptoHasher } from 'bun'

import { AUTH_SECRET } from '../../../lib/env'
import type { Json, Script, Step } from '../../lib/script'
import { appSession, DANA, field, NEW_PASSWORD, post, REGISTER, USER_ID } from './common'
import { normalise } from './normalise'

/** `deriveKey(secret, 'sousvide invite code v1')` of `server/invites.ts`: HKDF-SHA-256, no salt. */
async function inviteKey(secret: string): Promise<Uint8Array> {
	const encoder = new TextEncoder()

	const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, [
		'deriveBits',
	])

	const bits = await crypto.subtle.deriveBits(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new Uint8Array(),
			info: encoder.encode('sousvide invite code v1'),
		},
		material,
		256,
	)

	return new Uint8Array(bits)
}

const KEY = await inviteKey(AUTH_SECRET)

/** How `server/invites.ts` stores a six-letter code: HMAC-SHA-256 under the invite key. */
function shortHash(code: string): string {
	return new CryptoHasher('sha256', KEY).update(code).digest('hex')
}

/** How it stores a 22-character token: SHA-256. */
function legacyHash(token: string): string {
	return new CryptoHasher('sha256').update(token).digest('hex')
}

const HOUR = 3_600_000

/** Made here once: both stacks start from the same copy. */
const NOW = Date.now()

const LEGACY = {
	valid: 'contractInviteLegacy01',
	used: 'contractInviteUsed0001',
	expired: 'contractInviteGone0001',
	late: 'contractInviteLate0001',
	unknown: 'contractInviteNope0001',
}

const SHORT = {
	valid: 'QWERTY',
	link: 'ASDFGH',
	spare: 'MNBVCX',
	used: 'ZXCVBN',
	expired: 'POIUYT',
	late: 'LKJHGF',
	unknown: 'ZZZZZZ',
}

interface Invite {
	hash: string
	expiresAt: number
	usedAt?: number
}

function inviteRow({ hash, expiresAt, usedAt }: Invite): string {
	return `INSERT INTO invites (codeHash, createdBy, usedBy, createdAt, expiresAt, usedAt) VALUES ('${hash}', NULL, NULL, ${NOW - HOUR}, ${expiresAt}, ${usedAt ?? 'NULL'})`
}

const live = NOW + 48 * HOUR

const setup = [
	inviteRow({ hash: legacyHash(LEGACY.valid), expiresAt: live }),
	inviteRow({ hash: legacyHash(LEGACY.used), expiresAt: live, usedAt: NOW - HOUR }),
	inviteRow({ hash: legacyHash(LEGACY.expired), expiresAt: NOW - HOUR }),
	inviteRow({ hash: legacyHash(LEGACY.late), expiresAt: live }),
	inviteRow({ hash: shortHash(SHORT.valid), expiresAt: live }),
	inviteRow({ hash: shortHash(SHORT.link), expiresAt: live }),
	inviteRow({ hash: shortHash(SHORT.spare), expiresAt: live }),
	inviteRow({ hash: shortHash(SHORT.used), expiresAt: live, usedAt: NOW - HOUR }),
	inviteRow({ hash: shortHash(SHORT.expired), expiresAt: NOW - 1000 }),
	inviteRow({ hash: shortHash(SHORT.late), expiresAt: live }),
]

/** A registration from `address`; `body` adds to or overrides the fields. */
function register(name: string, address: string, body: Record<string, Json>): Step {
	return post(`register invite: ${name}`, REGISTER, {
		json: { username: 'invited_nobody', password: NEW_PASSWORD, client: 'ios', ...body },
		headers: { 'x-forwarded-for': address },
	})
}

interface Creation {
	address: string
	username: string
	invitation: string
}

/** A registration that creates `username`'s account, its session and id captured. */
function created(name: string, { address, username, invitation }: Creation): Step {
	return {
		...register(name, address, { username, invitation }),
		capture: { ...appSession(username), [`${username}_id`]: field(USER_ID) },
	}
}

interface Try {
	address: string
	code: string
	repeat?: number
}

/** The `/signup` gate's `invitation` intent from `address`, `repeat` times. */
function gate(name: string, { address, code, repeat = 1 }: Try): Step {
	return {
		name: `signup gate: ${name}`,
		method: 'POST',
		path: '/signup',
		as: 'anonymous',
		text: new URLSearchParams({ intent: 'invitation', code }).toString(),
		headers: {
			'content-type': 'application/x-www-form-urlencoded',
			'x-forwarded-for': address,
		},
		repeat,
	}
}

/** TEST-NET-2 addresses, one per test. */
function v4(index: number): string {
	return `198.51.100.${index}`
}

const redeeming: Step[] = [
	register('no invitation', v4(1), {}),
	register('an empty invitation', v4(2), { invitation: '' }),
	register('not a code', v4(3), { invitation: 'nope' }),
	register('an unknown code', v4(4), { invitation: SHORT.unknown }),
	register('an unknown token', v4(5), { invitation: LEGACY.unknown }),
	register('a token in the wrong case', v4(6), { invitation: LEGACY.valid.toLowerCase() }),
	register('a used code', v4(7), { invitation: SHORT.used }),
	register('a used token', v4(8), { invitation: LEGACY.used }),
	register('an expired code', v4(9), { invitation: SHORT.expired }),
	register('an expired token', v4(10), { invitation: LEGACY.expired }),
	register('seven letters', v4(11), { invitation: `${SHORT.valid}A` }),
	register('a valid code, a taken name', v4(12), {
		invitation: SHORT.spare,
		username: DANA.username,
	}),
	register('a valid code, a short password', v4(13), {
		invitation: SHORT.spare,
		username: 'invited_short_pw',
		password: 'short',
	}),
	register('a valid code, a bad name', v4(14), { invitation: SHORT.spare, username: 'a!' }),
	created('a valid token', {
		address: v4(15),
		username: 'invited_token',
		invitation: LEGACY.valid,
	}),
	register('the token again', v4(16), { invitation: LEGACY.valid, username: 'invited_again' }),
	created('a valid code, typed loosely', {
		address: v4(17),
		username: 'invited_code',
		invitation: ` ${SHORT.valid.slice(0, 3).toLowerCase()}-${SHORT.valid.slice(3).toLowerCase()} `,
	}),
	register('the code again', v4(18), { invitation: SHORT.valid, username: 'invited_again' }),
	// A link (`:`) and non-ASCII input are parsed by Bun's `parseInvitation`
	created('a link', {
		address: v4(19),
		username: 'invited_link',
		invitation: `http://sousvide.test/signup?invitation=${SHORT.link}`,
	}),
	register('non-ASCII', v4(20), { invitation: 'QWÉRTY' }),
	register('an invitation over 64 characters', v4(21), { invitation: 'Q'.repeat(65) }),
	{
		name: 'GET /api/account as the invited',
		path: '/api/account',
		as: 'anonymous',
		headers: { authorization: 'Bearer {{invited_token_access}}' },
	},
]

/** IPv6 /64s in one /48. */
function v6(net: number): string {
	return `2001:db8:48:${net}::1`
}

const limits: Step[] = [
	// `register`: three an hour per address, spent before the invitation
	{ ...register('register bucket', v4(30), { invitation: SHORT.unknown }), repeat: 4 },
	// `invitation`: five tries per address, shared with the gate
	gate('five tries', { address: v4(31), code: 'nope', repeat: 5 }),
	gate('a sixth try', { address: v4(31), code: 'nope' }),
	register('after the gate spent the address', v4(31), { invitation: LEGACY.late }),
	// `invitation48`: twenty per /48, spread over four /64s
	gate('a /64', { address: v6(1), code: 'nope', repeat: 5 }),
	gate('a second /64', { address: v6(2), code: 'nope', repeat: 5 }),
	gate('a third /64', { address: v6(3), code: 'nope', repeat: 5 }),
	gate('a fourth /64', { address: v6(4), code: 'nope', repeat: 5 }),
	register('a fresh /64 of a spent /48', v6(5), { invitation: LEGACY.late }),
	register('another /48', '2001:db8:49:1::1', { invitation: 'nope' }),
	// The six-letter-code budget: 100 tries an hour across every address
	...Array.from({ length: 21 }, (_, index) =>
		gate(`six letters from address ${index + 1}`, {
			address: v4(100 + index),
			code: SHORT.unknown,
			repeat: 5,
		}),
	),
	register('a valid code after the budget', v4(200), {
		invitation: SHORT.late,
		username: 'invited_late_code',
	}),
	created('a valid token after the budget', {
		address: v4(201),
		username: 'invited_late',
		invitation: LEGACY.late,
	}),
]

export const inviteScript: Script = {
	area: 'api:account',
	profiles: ['invite'],
	setup,
	steps: [...redeeming, ...limits],
	// The gate's page draws the logo with a gradient id made up per render
	normalise: (text) => normalise(text).replaceAll(/logo-[0-9a-f]{8}\b/gu, 'logo-<id>'),
}

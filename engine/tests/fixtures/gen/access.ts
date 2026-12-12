import { type } from 'arktype'
import { errors, jwtVerify } from 'jose'

import { createTokenService } from '../../../../packages/app/src/server/auth/tokens'
import { userRowFactory } from '../../../../packages/app/tests/factories/user'
import { createTestDb } from '../../../../packages/app/tests/setup/db'
import { type Case, FORGED_CASES, kid } from './access-forged'
import {
	clock,
	KEYSET_NAMES,
	KEYSETS,
	type Keyset,
	SECRETS,
	START,
	GENERATED_BY,
	writeFixture,
} from './common'

const TOLERANCE_SECONDS = 30

const sessionClaims = type({ sub: 'string', sid: 'string' })

class UnknownKidError extends Error {
	public override name = 'UnknownKidError'
}

/** The jose error code that `verifyAccess` swallows, computed with its exact options. */
async function reasonOf(jwt: string, secrets: readonly string[], nowMs: number): Promise<string> {
	const keys = secrets.map((secret) => ({
		kid: kid(secret),
		secret: new TextEncoder().encode(secret),
	}))

	try {
		const { payload } = await jwtVerify(
			jwt,
			(header) => {
				const key = keys.find((candidate) => candidate.kid === header.kid)

				if (!key) {
					throw new UnknownKidError()
				}

				return key.secret
			},
			{
				algorithms: ['HS256'],
				clockTolerance: TOLERANCE_SECONDS,
				currentDate: new Date(nowMs),
				requiredClaims: ['sub', 'exp'],
			},
		)

		return sessionClaims(payload) instanceof type.errors ? 'INVALID_CLAIMS' : 'OK'
	} catch (error) {
		if (error instanceof UnknownKidError) {
			return 'UNKNOWN_KID'
		}

		if (error instanceof errors.JOSEError) {
			return error.code
		}

		throw error
	}
}

/** Runs `run` with `crypto.getRandomValues` filling a counter, so the session it creates is the same every run. */
function withFixedRandomness<T>(run: () => T): T {
	const original = crypto.getRandomValues.bind(crypto)
	let next = 0

	crypto.getRandomValues = <A extends ArrayBufferView | null>(array: A): A => {
		if (array instanceof Uint8Array) {
			for (let index = 0; index < array.length; index += 1) {
				array[index] = next
				next = (next + 1) % 256
			}
		}

		return array
	}

	try {
		return run()
	} finally {
		crypto.getRandomValues = original
	}
}

/** Every access-token case: tokens the real service signs, and forged ones it must judge. */
export async function accessFixtures(): Promise<void> {
	const { db } = createTestDb()
	const user = await userRowFactory.transient({ db }).create()

	const services = new Map(
		KEYSET_NAMES.map((name) => [
			name,
			createTokenService({ db, secrets: KEYSETS[name], now: () => clock.now }),
		]),
	)

	function service(name: Keyset): ReturnType<typeof createTokenService> {
		const found = services.get(name)

		if (!found) {
			throw new Error(`No keyset ${name}`)
		}

		return found
	}

	clock.now = START

	const signed = await service('primary').signAccess({ sub: user.id, sid: 'sid-1' })
	const rotatedSigned = await service('rotated').signAccess({ sub: user.id, sid: 'sid-2' })
	const session = withFixedRandomness(() => service('primary').createSession(user.id, null))
	const toRevoke = await service('primary').signAccess({ sub: user.id, sid: session.sessionId })

	service('primary').revokeSession(session.sessionId)

	const cases: Case[] = [
		{ name: 'signed by the service', token: signed },
		{ name: 'signed by the service, at its expiry', token: signed, at: 600_000 },
		{ name: 'signed by the service, 29.999 s past expiry', token: signed, at: 629_999 },
		{ name: 'signed by the service, 30 s past expiry', token: signed, at: 630_000 },
		{
			name: 'signed by the service, verified a year earlier',
			token: signed,
			at: -365 * 86_400_000,
		},
		{ name: 'old secret after rotation', token: signed, keyset: 'rotated' },
		{ name: 'new secret before rotation', token: rotatedSigned, keyset: 'primary' },
		{ name: 'new secret after rotation', token: rotatedSigned, keyset: 'rotated' },
		{ name: 'secret dropped from the list', token: signed, keyset: 'other' },
		{ name: 'revoked session', token: toRevoke },
		...FORGED_CASES,
	]

	const results = []

	for (const { name, token, keyset = 'primary', at = 0 } of cases) {
		clock.now = START + at

		// oxlint-disable-next-line eslint/no-await-in-loop -- cases share one clock, so they run in order
		const claims = await service(keyset).verifyAccess(token)
		// oxlint-disable-next-line eslint/no-await-in-loop -- cases share one clock, so they run in order
		const reason = await reasonOf(token, KEYSETS[keyset], clock.now)
		const revoked = reason === 'OK' && claims === null

		if (revoked && token !== toRevoke) {
			throw new Error(`Case ${name}: jose accepts but the service rejects`)
		}

		results.push({
			name,
			keyset,
			nowMs: clock.now,
			token,
			claims,
			reason: revoked ? 'REVOKED' : reason,
		})
	}

	const kids = Object.fromEntries(Object.values(SECRETS).map((secret) => [secret, kid(secret)]))

	await writeFixture(
		'access-tokens',
		JSON.stringify(
			{
				generatedBy: GENERATED_BY,
				keysets: KEYSETS,
				kids,
				revokedSessions: [session.sessionId],
				cases: results,
			},
			null,
			'\t',
		),
	)
}

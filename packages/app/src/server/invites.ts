import { CryptoHasher } from 'bun'

import { and, count, gt, inArray, isNull } from 'drizzle-orm'

import {
	INVITATION_ALPHABET,
	INVITATION_LENGTH,
	parseInvitation,
	type Invitation,
} from '../lib/invitation-code'
import { deriveKey, readAuthSecrets } from './auth/secrets'
import { db } from './db'
import { invitesTable } from './db/schema/users'
import type { LibraryDb } from './db/types'

const INVITE_TTL_MS = 72 * 60 * 60_000

/** Six letters are guessable, so only a few may exist at once. */
const MAX_ACTIVE_INVITES = 20

const MAX_COLLISION_RETRIES = 5

/** Domain separation: the key that hashes invite codes is used for nothing else. */
const KEY_INFO = 'sousvide invite code v1'

/** 24 letters fit 10 times into 240 values, so bytes from 240 up are refused instead of folded in unevenly. */
const UNBIASED_LIMIT = INVITATION_ALPHABET.length * Math.floor(256 / INVITATION_ALPHABET.length)

export class InviteLimitError extends Error {
	public override name = 'InviteLimitError'

	public constructor() {
		super(`Already ${MAX_ACTIVE_INVITES} active invites. Wait for one to be used or to expire.`)
	}
}

export class InviteSecretsError extends Error {
	public override name = 'InviteSecretsError'

	public constructor() {
		super(
			'No auth secret found. Set SOUSVIDE_AUTH_SECRETS, or run with the SOUSVIDE_DATA_DIR of the instance that holds its auth-secret file, so invites match the running server.',
		)
	}
}

/** The first key hashes new invites; all of them are tried on lookup, so rotating secrets keeps live invites working. */
export type InviteKeys = readonly Uint8Array[]

/** The invite keys for a list of auth secrets, first secret first. */
export async function deriveInviteKeys(secrets: readonly string[]): Promise<InviteKeys> {
	const keys = await Promise.all(
		secrets.map(async (secret) => {
			const key = await deriveKey(secret, KEY_INFO)

			return key
		}),
	)

	return keys
}

async function deriveConfiguredKeys(): Promise<InviteKeys> {
	const secrets = await readAuthSecrets()

	if (secrets === null) {
		throw new InviteSecretsError()
	}

	return deriveInviteKeys(secrets)
}

let configuredKeys: Promise<InviteKeys> | null = null

/** Keys from the instance's configured secrets or its existing secret file; never generates one. */
export async function inviteKeys(): Promise<InviteKeys> {
	configuredKeys ??= deriveConfiguredKeys()

	try {
		return await configuredKeys
	} catch (error) {
		// A missing secret may be fixed without restarting, so don't cache the failure.
		configuredKeys = null
		throw error
	}
}

/** Unkeyed SHA-256 of a legacy token: how 22-character invites have always been stored. */
export function legacyInviteHash(token: string): string {
	return new CryptoHasher('sha256').update(token).digest('hex')
}

function shortInviteHash(key: Uint8Array, code: string): string {
	return new CryptoHasher('sha256', key).update(code).digest('hex')
}

/**
 * Every stored hash `invitation` could have: its SHA-256 for a legacy token, an HMAC per configured
 * secret for a short code. The two never share a hash, so a short code can't match a legacy row.
 */
export function inviteHashes(invitation: Invitation, keys: InviteKeys): string[] {
	return invitation.kind === 'legacy'
		? [legacyInviteHash(invitation.token)]
		: keys.map((key) => shortInviteHash(key, invitation.code))
}

/** Hashes for raw user input, or null when it isn't an invitation at all. */
async function inviteHashesFor(input: string): Promise<string[] | null> {
	const invitation = parseInvitation(input)

	if (invitation === null) {
		return null
	}

	return inviteHashes(invitation, await inviteKeys())
}

/**
 * The stored hashes of the invite a registration offers, if it can be redeemed now: none are needed
 * unless the instance is invite-only (`state`). Only reads: the registration transaction redeems it
 * and wins any race. Null when the input isn't a usable invite.
 */
export async function redeemableInviteHashes(
	state: 'first' | 'invite' | 'open',
	input: string,
	database: LibraryDb = db,
): Promise<readonly string[] | null> {
	if (state !== 'invite') {
		return []
	}

	const hashes = await inviteHashesFor(input)

	return hashes !== null && isInviteRedeemable(hashes, database) ? hashes : null
}

/** Six letters from the generation alphabet, uniformly. */
export function generateInviteCode(
	randomBytes: (length: number) => Uint8Array = (length) =>
		crypto.getRandomValues(new Uint8Array(length)),
): string {
	let code = ''

	while (code.length < INVITATION_LENGTH) {
		for (const byte of randomBytes(16)) {
			if (byte < UNBIASED_LIMIT && code.length < INVITATION_LENGTH) {
				code += INVITATION_ALPHABET[byte % INVITATION_ALPHABET.length]
			}
		}
	}

	return code
}

function isCollision(error: Error): boolean {
	return (
		error.message.includes('UNIQUE constraint failed: invites.codeHash') ||
		(error.cause instanceof Error && isCollision(error.cause))
	)
}

interface CreateInviteOptions {
	database?: typeof db
	generateCode?: () => string
	keys?: InviteKeys
}

/**
 * Creates a single-use invite and returns its code, which is never stored in the clear. At most 20
 * invites may be active (unused and unexpired); the count and the insert are one immediate
 * transaction, so concurrent creators can't both slip under the cap. A code that collides with an
 * existing row is replaced by a fresh one a few times before giving up.
 */
export async function createInvite(
	createdBy: string | null,
	{ database = db, generateCode = generateInviteCode, keys }: CreateInviteOptions = {},
): Promise<string> {
	const [key] = keys ?? (await inviteKeys())

	for (let attempt = 0; attempt < MAX_COLLISION_RETRIES; attempt += 1) {
		const code = generateCode()
		const now = Date.now()
		const createdAt = new Date(now)
		const unexpired = gt(invitesTable.expiresAt, createdAt)

		try {
			database.transaction(
				(tx) => {
					const [{ active }] = tx
						.select({ active: count() })
						.from(invitesTable)
						.where(and(isNull(invitesTable.usedAt), unexpired))
						.all()

					if (active >= MAX_ACTIVE_INVITES) {
						throw new InviteLimitError()
					}

					tx.insert(invitesTable)
						.values({
							codeHash: shortInviteHash(key, code),
							createdBy,
							createdAt,
							expiresAt: new Date(now + INVITE_TTL_MS),
						})
						.run()
				},
				{ behavior: 'immediate' },
			)

			return code
		} catch (error) {
			if (!(error instanceof Error) || !isCollision(error)) {
				throw error
			}
		}
	}

	throw new Error('Could not find an unused invite code. Try again.')
}

/** Whether one of `hashes` is an unused, unexpired invite. Reads only, so checking never spends a code. */
export function isInviteRedeemable(hashes: readonly string[], database: LibraryDb = db): boolean {
	if (hashes.length === 0) {
		return false
	}

	const now = new Date()
	const unexpired = gt(invitesTable.expiresAt, now)

	const matches = database
		.select({ codeHash: invitesTable.codeHash })
		.from(invitesTable)
		.where(and(inArray(invitesTable.codeHash, [...hashes]), isNull(invitesTable.usedAt), unexpired))
		.limit(1)
		.all()

	return matches.length > 0
}

/**
 * Marks the invite used by `userId` if it exists, is unexpired and unused. One conditional UPDATE,
 * so concurrent redemptions of the same code can't both succeed.
 */
export function redeemInvite(
	hashes: readonly string[],
	userId: string,
	database: LibraryDb = db,
): boolean {
	if (hashes.length === 0) {
		return false
	}

	const now = new Date()
	const unexpired = gt(invitesTable.expiresAt, now)

	const redeemed = database
		.update(invitesTable)
		.set({ usedBy: userId, usedAt: now })
		.where(and(inArray(invitesTable.codeHash, [...hashes]), isNull(invitesTable.usedAt), unexpired))
		.returning({ codeHash: invitesTable.codeHash })
		.all()

	return redeemed.length > 0
}

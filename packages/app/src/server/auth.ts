import { password } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { count, eq } from 'drizzle-orm'

import { isEmailTakenError, isValidEmail, normalizeEmail } from '../lib/email'
import { userCache } from './auth/user-cache'
import { config } from './config'
import { db } from './db'
import { playlistsTable, systemPlaylists } from './db/schema/library'
import { usersTable } from './db/schema/users'
import type { LibraryDb } from './db/types'
import { redeemableInviteHashes, redeemInvite } from './invites'
import { checkLimits, clientIp, ipKey, signInAccountChecks, signInIpChecks } from './limits'
import { checkPassword, type PasswordError } from './password-policy'
import { hashPassword, verifyPassword } from './password-work'
import { reserveSignInAttempt } from './signin-backoff'
import { normalizeDisplayName, type User } from './user'

export type AuthError =
	| 'INVALID_EMAIL'
	| 'EMAIL_IS_ALREADY_TAKEN'
	| 'INVALID_DISPLAY_NAME'
	| 'INVALID_USERNAME'
	| 'USERNAME_IS_ALREADY_TAKEN'
	| PasswordError
	| 'PASSWORDS_DO_NOT_MATCH'
	| 'INVALID_USERNAME_OR_PASSWORD'
	| 'INVITE_INVALID'
	| 'REGISTRATION_CLOSED'

export type RegistrationMode = 'open' | 'invite' | 'closed'

/** What the sign-up page asks for: `first` is an empty instance, where the first account becomes admin. */
export function registrationState(
	mode: RegistrationMode = config.sousvideRegistration,
	database: LibraryDb = db,
): RegistrationMode | 'first' {
	const [{ total }] = database.select({ total: count() }).from(usersTable).all()

	return total === 0 ? 'first' : mode
}

class RegistrationRejectedError extends Error {
	public override name = 'RegistrationRejectedError'
	public readonly reason: 'INVITE_INVALID' | 'REGISTRATION_CLOSED'

	public constructor(reason: 'INVITE_INVALID' | 'REGISTRATION_CLOSED') {
		super(reason)
		this.reason = reason
	}
}

interface RegisterOptions {
	displayName?: string
	email?: string
	inviteCode?: string
	mode?: RegistrationMode
	/** When given (the sign-up form always sends it), it must equal the password. Older callers omit it. */
	repeatPassword?: string
	database?: typeof db
}

export type UserRow = typeof usersTable.$inferSelect

// oxlint-disable-next-line eslint/require-unicode-regexp
const USERNAME_PATTERN = /^[a-z0-9_.]{3,30}$/

/** The policy rule the password breaks, or that the repeat (when the form sent one) differs from it. */
function passwordProblem(
	newPassword: string,
	repeatPassword: string | undefined,
	username: string,
): PasswordError | 'PASSWORDS_DO_NOT_MATCH' | null {
	if (repeatPassword !== undefined && repeatPassword !== newPassword) {
		return checkPassword(newPassword, username) ?? 'PASSWORDS_DO_NOT_MATCH'
	}

	return checkPassword(newPassword, username)
}

/** Verified against when the username doesn't exist, so response time doesn't reveal which usernames are taken. */
const DUMMY_HASH = await password.hash('dummy-password')

export async function register(
	username: string,
	newPassword: string,
	{
		inviteCode = '',
		displayName: nameInput = '',
		email: emailInput = '',
		mode = config.sousvideRegistration,
		repeatPassword,
		database = db,
	}: RegisterOptions = {},
): Promise<UserRow | AuthError> {
	// Eligibility comes first, so a bad or missing invite never learns whether a username or email is taken.
	const state = registrationState(mode, database)

	if (state === 'closed') {
		return 'REGISTRATION_CLOSED'
	}

	const inviteHashes = await redeemableInviteHashes(state, inviteCode, database)

	if (inviteHashes === null) {
		return 'INVITE_INVALID'
	}

	const normalizedUsername = username.trim().toLowerCase()

	if (!USERNAME_PATTERN.test(normalizedUsername)) {
		return 'INVALID_USERNAME'
	}

	const displayName = nameInput.trim() === '' ? null : normalizeDisplayName(nameInput)
	const email = normalizeEmail(emailInput)

	if (displayName === null && nameInput.trim() !== '') {
		return 'INVALID_DISPLAY_NAME'
	}

	if (!isValidEmail(email)) {
		return 'INVALID_EMAIL'
	}

	const passwordError = passwordProblem(newPassword, repeatPassword, normalizedUsername)

	if (passwordError) {
		return passwordError
	}

	const [existing] = await database
		.select({ id: usersTable.id })
		.from(usersTable)
		.where(eq(usersTable.username, normalizedUsername))

	// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/strict-boolean-expressions
	if (existing) {
		return 'USERNAME_IS_ALREADY_TAKEN'
	}

	const passwordHash = await hashPassword(newPassword)

	try {
		// One immediate transaction checks "no users yet" and redeems the invite together.
		// Two first registrations can't both become admin, and a code can't be used twice.
		return database.transaction(
			(tx) => {
				const first = registrationState(mode, tx) === 'first'

				if (!first && mode === 'closed') {
					throw new RegistrationRejectedError('REGISTRATION_CLOSED')
				}

				const [user] = tx
					.insert(usersTable)
					.values({
						username: normalizedUsername,
						passwordHash,
						displayName,
						email,
						role: first ? 'admin' : 'user',
					})
					.returning()
					.all()

				if (!first && mode === 'invite' && !redeemInvite(inviteHashes, user.id, tx)) {
					throw new RegistrationRejectedError('INVITE_INVALID')
				}

				tx.insert(playlistsTable).values(systemPlaylists(user.id)).run()

				return user
			},
			{ behavior: 'immediate' },
		)
	} catch (error) {
		if (error instanceof RegistrationRejectedError) {
			return error.reason
		}

		if (error instanceof Error && isEmailTakenError(error)) {
			return 'EMAIL_IS_ALREADY_TAKEN'
		}

		throw error
	}
}

export async function signIn(
	username: string,
	plainPassword: string,
): Promise<UserRow | AuthError> {
	const [user] = await db
		.select()
		.from(usersTable)
		.where(eq(usersTable.username, username.trim().toLowerCase()))

	// oxlint-disable-next-line typescript/no-unnecessary-condition
	const valid = await verifyPassword(plainPassword, user?.passwordHash ?? DUMMY_HASH)

	// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/strict-boolean-expressions
	return user && valid ? user : 'INVALID_USERNAME_OR_PASSWORD'
}

/** Sets a new password after the caller has re-authenticated; returns the policy error, if any. */
export async function changePassword(
	user: User,
	newPassword: string,
): Promise<PasswordError | null> {
	const policyError = checkPassword(newPassword, user.username)

	if (policyError) {
		return policyError
	}

	const passwordHash = await hashPassword(newPassword)
	await db.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, user.id))
	userCache.delete(user.id)

	return null
}

/**
 * One line per failed sign-in, for fail2ban: `[auth] signin failed ip=<ip> user=<username>`. The
 * username is percent-encoded so it can't carry spaces or newlines, and comes last so it can't
 * forge the `ip=` field. The password is never logged.
 */
export function logFailedSignIn(ip: string, username: string): void {
	invariant.warn(`[auth] signin failed ip=${ip} user=${encodeURIComponent(username)}`)
}

/**
 * Re-checks the signed-in user's password before a sensitive action (password change, account
 * deletion). It shares sign-in's limits and backoff buckets, so a stolen session can't be used to
 * guess the password faster than the sign-in form allows. Returns `{ retryAfter }` (seconds) when
 * rate limited, like the sign-in route, and logs failures for fail2ban the same way.
 */
export async function requireRecentAuth(
	user: User,
	currentPassword: string,
	{ request, clientAddress }: { request: Request; clientAddress: string },
): Promise<'OK' | 'INVALID_PASSWORD' | { retryAfter: number }> {
	const rawIp = clientIp(request, clientAddress)
	const ip = ipKey(rawIp)

	const retryAfter = checkLimits(
		...signInIpChecks(rawIp),
		...signInAccountChecks(rawIp, user.username),
	)

	if (retryAfter !== null) {
		return { retryAfter }
	}

	const attempt = reserveSignInAttempt(user.username, ip)

	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	if (typeof attempt === 'number') {
		return { retryAfter: attempt }
	}

	try {
		const rows = await db
			.select({ passwordHash: usersTable.passwordHash })
			.from(usersTable)
			.where(eq(usersTable.id, user.id))

		// The account may have been deleted since the session was resolved.
		const row = rows.at(0)

		if (row !== undefined && (await verifyPassword(currentPassword, row.passwordHash))) {
			attempt.success()

			return 'OK'
		}

		attempt.failure()
		logFailedSignIn(rawIp, user.username)

		return 'INVALID_PASSWORD'
	} finally {
		attempt.release()
	}
}

export function formString(form: FormData, name: string): string {
	const value = form.get(name)

	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	return typeof value === 'string' ? value : ''
}

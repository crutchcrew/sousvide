import { EMAIL_ERRORS, isValidEmail, normalizeEmail } from '#/lib/email'
import { changePassword, requireRecentAuth } from '#/server/auth'
import { apiTokens } from '#/server/auth/invidious/api-tokens'
import { basicAuth } from '#/server/auth/invidious/basic-cache'
import { pairings } from '#/server/auth/pairings'
import { tokenService } from '#/server/auth/token-service'
import { db } from '#/server/db'
import { importGravatar } from '#/server/gravatar'
import { HttpError } from '#/server/http'
import { LIMITS, rateLimit } from '#/server/limits'
import { PASSWORD_MESSAGES } from '#/server/password-policy'
import { normalizeDisplayName, type User } from '#/server/user'

import { assertNotLastAdmin, deleteAccount, setProfile } from './server'

/*
 * The account's writes, one function each. `/api/account/**` (JSON) and the settings page's form
 * posts (`settings-form.ts`) call the same one, so a rule can't differ between the app and the web.
 * A refusal is an `HttpError`: the route answers it as JSON, the page shows its message in place.
 */

/** A refusal that carries a wait: the route answers 429 with `Retry-After`, the page says to wait. */
export interface Limited {
	retryAfter: number
}

/** The request a password is re-checked for: sign-in's limits and backoff count its address. */
export interface Client {
	request: Request
	clientAddress: string
}

/** A field left out keeps its stored value; null or a blank string clears it. */
export interface ProfileChanges {
	displayName?: string | null
	email?: string | null
}

/** Saves the display name and the email together and returns the account as it now reads. */
export async function updateProfile(user: User, changes: ProfileChanges): Promise<User> {
	const nameInput = changes.displayName === undefined ? user.displayName : changes.displayName
	const displayName = nameInput === null ? null : normalizeDisplayName(nameInput)

	if (displayName === null && nameInput !== null && nameInput.trim() !== '') {
		throw new HttpError(
			400,
			'INVALID_DISPLAY_NAME',
			'Enter a name of 1–50 characters without control characters',
		)
	}

	const email = changes.email === undefined ? user.email : normalizeEmail(changes.email ?? '')

	if (!isValidEmail(email)) {
		throw new HttpError(400, 'INVALID_EMAIL', EMAIL_ERRORS.INVALID_EMAIL)
	}

	await setProfile(user.id, displayName, email)

	return { ...user, displayName, email }
}

/**
 * Changes the password after re-checking the current one, then signs every other session out, the
 * Invidious API tokens, cached Basic credentials and TV pairings the user approved included.
 * `keepSessionId` is the caller's own session, which stays signed in.
 */
export async function changeAccountPassword(
	user: User,
	passwords: { currentPassword: string; newPassword: string },
	{ keepSessionId, ...client }: Client & { keepSessionId: string | null },
): Promise<Limited | null> {
	const auth = await requireRecentAuth(user, passwords.currentPassword, client)

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- requireRecentAuth returns a code or the wait.
	if (typeof auth === 'object') {
		return auth
	}

	if (auth === 'INVALID_PASSWORD') {
		throw new HttpError(400, 'INVALID_PASSWORD', 'Current password is incorrect')
	}

	const error = await changePassword(user, passwords.newPassword)

	if (error) {
		throw new HttpError(400, error, PASSWORD_MESSAGES[error])
	}

	tokenService.revokeAllSessions(user.id, { except: keepSessionId ?? undefined })
	apiTokens.revokeAll(user.id)
	basicAuth.deleteUser(user.id)
	pairings.dropApprovedBy(user.id)

	return null
}

/**
 * Deletes the caller's account for good. The username typed back and the password are the
 * confirmation: a replayed or forged request without them changes nothing.
 */
export async function deleteOwnAccount(
	user: User,
	confirmation: { username: string; password: string },
	client: Client,
): Promise<Limited | null> {
	if (confirmation.username !== user.username) {
		throw new HttpError(400, 'USERNAME_MISMATCH', 'Username does not match')
	}

	const auth = await requireRecentAuth(user, confirmation.password, client)

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- requireRecentAuth returns a code or the wait.
	if (typeof auth === 'object') {
		return auth
	}

	if (auth === 'INVALID_PASSWORD') {
		throw new HttpError(400, 'INVALID_PASSWORD', 'Password is incorrect')
	}

	// Checked here too because the sessions are revoked before the transaction that deletes the account.
	assertNotLastAdmin(db, user.id)
	// Revoke first: the cascade deletes the rows, and the revoked set rejects other browsers without a DB read.
	tokenService.revokeAllSessions(user.id)
	pairings.dropApprovedBy(user.id)
	await deleteAccount(user.id)

	return null
}

/**
 * Imports the avatar from Gravatar and returns its URL. The account's stored email is used when
 * there is one; otherwise `emailInput` is, once, and is not kept. Lookups share one hourly budget.
 */
export async function importAccountGravatar(
	user: User,
	emailInput: string | undefined,
): Promise<string | Limited> {
	const email = user.email ?? normalizeEmail(emailInput ?? '')

	if (email === null || !isValidEmail(email)) {
		throw new HttpError(400, 'INVALID_EMAIL', EMAIL_ERRORS.INVALID_EMAIL)
	}

	const limit = rateLimit(`user:${user.id}:gravatar`, LIMITS.gravatarImport, `user:${user.id}`)

	if (!limit.allowed) {
		return { retryAfter: limit.retryAfter }
	}

	const avatarUrl = await importGravatar(user.id, email)

	return avatarUrl
}

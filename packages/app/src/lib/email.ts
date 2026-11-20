export const EMAIL_HELPER =
	'Stored only on this instance, never shared. Used for your avatar now and account recovery later. Gravatar receives only a hash of it.'

export const EMAIL_ERRORS = {
	INVALID_EMAIL: 'Enter a valid email address.',
	EMAIL_IS_ALREADY_TAKEN:
		'This email is already used by another account. Sign in, or use a different address.',
}

/* WHATWG valid e-mail address grammar, including single-label domains and dot local parts. */
const EMAIL_PATTERN =
	/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u

export function normalizeEmail(input: string): string | null {
	return input.trim().toLowerCase() || null
}

/** Accepts normalized optional addresses; no provider-specific dot or plus folding. */
export function isValidEmail(email: string | null): boolean {
	return (
		email === null || (email.length <= 254 && email.indexOf('@') <= 64 && EMAIL_PATTERN.test(email))
	)
}

/** Drizzle wraps SQLite errors; match only this column's unique violation. */
export function isEmailTakenError(error: Error): boolean {
	return (
		error.message.includes('UNIQUE constraint failed: users.email') ||
		(error.cause instanceof Error && isEmailTakenError(error.cause))
	)
}

import { EMAIL_ERRORS } from './email'

/* Shown by the sign-up page and sent by the registration route, so both say the same thing. */
export const SIGNUP_ERRORS = {
	...EMAIL_ERRORS,
	INVALID_DISPLAY_NAME: 'Enter a name of 1–50 characters without control characters',
	USERNAME_IS_ALREADY_TAKEN: 'That username is taken.',
	INVALID_USERNAME: 'Username must be 3–30 letters, numbers, underscores or dots.',
	PASSWORD_TOO_SHORT: 'Password must be at least 8 characters.',
	PASSWORD_TOO_LONG: 'Password is too long.',
	PASSWORD_IS_USERNAME: 'Password must not be your username.',
	PASSWORD_TOO_COMMON: 'That password is too common. Choose another.',
	PASSWORDS_DO_NOT_MATCH: 'Passwords don’t match.',
	INVITE_INVALID: 'That code didn’t work. It may be wrong, already used or expired.',
	REGISTRATION_CLOSED: 'Registration is closed on this instance.',
	RATE_LIMITED: 'Too many attempts. Wait a bit and try again.',
	SERVER_BUSY: 'The server is busy. Try again in a moment.',
	BODY_TOO_LARGE: 'That request was too large. Try again.',
} as const

export const GENERIC_SIGNUP_ERROR = 'Something went wrong. Try again.'

/** The message for an error code from the server, or a generic one for a code this page doesn't know. */
export function signupErrorMessage(code: string): string {
	const known = Object.entries(SIGNUP_ERRORS).find(([key]) => key === code)

	return known?.[1] ?? GENERIC_SIGNUP_ERROR
}

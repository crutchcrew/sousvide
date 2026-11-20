import commonPasswordList from './common-passwords.txt?raw'

export type PasswordError =
	| 'PASSWORD_TOO_SHORT'
	| 'PASSWORD_TOO_LONG'
	| 'PASSWORD_IS_USERNAME'
	| 'PASSWORD_TOO_COMMON'

export const PASSWORD_MESSAGES = {
	PASSWORD_TOO_SHORT: 'Password must be at least 8 characters',
	PASSWORD_TOO_LONG: 'Password must be at most 128 characters',
	PASSWORD_IS_USERNAME: 'Password must not be your username',
	PASSWORD_TOO_COMMON: 'Password is too common. Choose another',
} as const satisfies Record<PasswordError, string>

const commonPasswords = new Set(
	commonPasswordList
		.split('\n')
		.map((line) => line.trim().toLowerCase())
		.filter((line) => line !== '' && !line.startsWith('#')),
)

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The first policy rule `password` breaks, or null. Length 8 to 128, not the username, not a common password. */
export function checkPassword(password: string, username: string): PasswordError | null {
	if (password.length > 128 * 4) {
		return 'PASSWORD_TOO_LONG'
	}

	const { length } = [...graphemes.segment(password)]

	if (length < 8) {
		return 'PASSWORD_TOO_SHORT'
	}

	if (length > 128) {
		return 'PASSWORD_TOO_LONG'
	}

	const lower = password.toLowerCase()

	if (lower === username.trim().toLowerCase()) {
		return 'PASSWORD_IS_USERNAME'
	}

	if (commonPasswords.has(lower)) {
		return 'PASSWORD_TOO_COMMON'
	}

	return null
}

/*
 * The one parser for invitation input, used by the sign-up page and the server so both agree on what
 * a code is. Isomorphic: no runtime built-ins.
 */

/** Generated codes use these 24 letters: no `I` or `O`, which read as `1` and `0`. */
export const INVITATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

export const INVITATION_LENGTH = 6

/* Pasted links can be long, but nothing legitimate is anywhere near this. */
const MAX_INPUT_LENGTH = 2048

/* 16 random bytes as unpadded base64url. */
const LEGACY_TOKEN = /^[A-Za-z0-9_-]{22}$/u

const SHORT_CODE = /^[A-Za-z]{6}$/u

const SEPARATORS = /[\s-]/gu

export type Invitation = { kind: 'legacy'; token: string } | { kind: 'short'; code: string }

/** The code in a whole invitation link (`invitation`, or the older `invite`), or the input unchanged. */
function unwrapLink(input: string): string | null {
	if (!URL.canParse(input)) {
		return input
	}

	const url = new URL(input)

	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return input
	}

	return url.searchParams.get('invitation') ?? url.searchParams.get('invite')
}

/**
 * What the input is, or null when it is neither. A legacy 22-character token is recognised first,
 * exactly as given: it is case-sensitive, so folding case or dropping separators before this check
 * could turn a different string into a valid-looking token. Only short input is then cleaned: spaces
 * and hyphens are dropped and the letters upper-cased. Anything else is rejected rather than
 * trimmed, so a bad paste can't become some other code, and a six-letter prefix of a longer string
 * is never a code.
 */
export function parseInvitation(input: string): Invitation | null {
	const trimmed = input.trim()

	if (trimmed === '' || trimmed.length > MAX_INPUT_LENGTH) {
		return null
	}

	const value = unwrapLink(trimmed)?.trim()

	if (value === undefined) {
		return null
	}

	if (LEGACY_TOKEN.test(value)) {
		return { kind: 'legacy', token: value }
	}

	const letters = value.replaceAll(SEPARATORS, '')

	return SHORT_CODE.test(letters) ? { kind: 'short', code: letters.toUpperCase() } : null
}

/** What a paste adds to the field: the code inside a link, or the pasted text itself, with spaces and hyphens dropped. */
export function pastedInvitationText(input: string): string {
	const trimmed = input.trim()

	return trimmed.length > MAX_INPUT_LENGTH
		? ''
		: (unwrapLink(trimmed) ?? '').trim().replaceAll(SEPARATORS, '')
}

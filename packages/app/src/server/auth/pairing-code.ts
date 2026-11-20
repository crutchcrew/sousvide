import { safeNextPath } from './next-path'

/* RFC 8628 §6.1: consonants only, so no word can be spelled and no letter reads as a digit. */
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'

const LENGTH = 8

/* The largest multiple of the alphabet's length up to 256: bytes from here up would favour the first letters. */
const UNBIASED_BYTE_LIMIT = 256 - (256 % ALPHABET.length)

const FORMAT = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`, 'u')

/** The canonical form of a typed or scanned code: upper case, without the dash or spaces; null when it can't be one. */
export function normalizeUserCode(input: string): string | null {
	const code = input.replaceAll(/[\s-]/gu, '').toUpperCase()

	return FORMAT.test(code) ? code : null
}

/** `KDBWTXRM` → `KDBW-TXRM`, the form the TV and the phone show. */
export function formatUserCode(code: string): string {
	return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** A fresh code in canonical form: 8 of 20 letters, about 34.5 bits. */
export function randomUserCode(): string {
	let code = ''

	while (code.length < LENGTH) {
		for (const byte of crypto.getRandomValues(new Uint8Array(LENGTH))) {
			if (byte < UNBIASED_BYTE_LIMIT && code.length < LENGTH) {
				code += ALPHABET[byte % ALPHABET.length]
			}
		}
	}

	return code
}

/**
 * Whether a `next` path has a `code` parameter, or leads there through a `next` of its own (the
 * sign-in pages pass theirs on). Each level is parsed as the page that reads it parses it, so
 * search text that merely contains `&code=` is not one.
 */
function carriesCode(next: string, depth = 0): boolean {
	if (next === '') {
		return false
	}

	// Nothing this site links to nests a `next` this deep.
	if (depth > 4) {
		return true
	}

	const parameters = URL.parse(next, 'http://localhost')?.searchParams

	return (
		parameters === undefined ||
		parameters.has('code') ||
		carriesCode(parameters.get('next') ?? '', depth + 1)
	)
}

/**
 * The redirect for a visit that another site started (a link or a redirect there, `Sec-Fetch-Site:
 * cross-site`) and that carries a pairing code: to the pair page without the code, or to the same
 * page with its `next` pointing there. Someone else chose that code, so its confirm screen must
 * not open, now or once the visitor has signed in. A QR scan and a typed address send `none`,
 * this site's own forms `same-origin`. Null for every other request.
 *
 * `routePattern` is the route the router matched, so no spelling of the pair page's address gets
 * past, and a `next` is followed through its own `next`, so a code nested in it doesn't either.
 * No other page reads a `code` parameter, so the path a `next` names is not compared at all.
 */
export function foreignPairCodeRedirect({
	request,
	url,
	routePattern,
}: {
	request: Request
	url: URL
	routePattern: string
}): Response | null {
	const navigation = request.method === 'GET' || request.method === 'HEAD'

	if (!navigation || request.headers.get('Sec-Fetch-Site') !== 'cross-site') {
		return null
	}

	const cleaned = new URL(url)

	if (routePattern === '/pair') {
		cleaned.pathname = '/pair'
		cleaned.search = ''
	} else {
		cleaned.searchParams.set('next', '/pair')
	}

	const carried =
		routePattern === '/pair'
			? url.searchParams.has('code')
			: carriesCode(url.searchParams.get('next') ?? '')

	return carried
		? new Response(null, {
				status: 302,
				// The address is the visitor's, so `//host/…` must not become a redirect to another site.
				headers: {
					Location: safeNextPath(cleaned.pathname + cleaned.search),
					'Cache-Control': 'no-store',
				},
			})
		: null
}

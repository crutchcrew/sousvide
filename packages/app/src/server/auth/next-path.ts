const ORIGIN = 'http://localhost'

/** A same-origin path with its query, or `/`. Rejects scheme-relative, backslash and control-character forms. */
export function safeNextPath(value: string | null | undefined): string {
	if (
		value === null ||
		value === undefined ||
		value === '' ||
		!value.startsWith('/') ||
		value.startsWith('//') ||
		value.startsWith('/\\')
	) {
		return '/'
	}

	for (const char of value) {
		const code = char.codePointAt(0)

		if (code === undefined || char === '\\' || code < 0x20 || code === 0x7f) {
			return '/'
		}
	}

	try {
		const url = new URL(value, ORIGIN)

		// Dot segments can leave a scheme-relative path behind: `/.//evil.com` becomes `//evil.com`.
		if (url.origin !== ORIGIN || url.pathname.startsWith('//') || url.pathname.startsWith('/\\')) {
			return '/'
		}

		return url.pathname + url.search
	} catch {
		return '/'
	}
}

/** The sign-in page address that returns to `url` afterwards. */
export function signInUrl(url: URL): string {
	return `/signin?next=${encodeURIComponent(url.pathname + url.search)}`
}

/** The other auth page's address, keeping `next` so hopping between sign-in and sign-up doesn't lose the destination. */
export function authPageUrl(page: '/signin' | '/signup', next: string): string {
	return next === '/' ? page : `${page}?next=${encodeURIComponent(next)}`
}

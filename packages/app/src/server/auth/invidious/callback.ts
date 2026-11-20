import { HttpError } from '../../http'

const FORBIDDEN = new Set([
	// oxlint-disable-next-line eslint/no-script-url -- Dangerous schemes are explicitly rejected.
	'javascript:',
	'data:',
	'vbscript:',
	'file:',
	'blob:',
	'about:',
	/* A token in a draft email, or handed to whatever Android app an intent names, reaches no app that asked for it. */
	'mailto:',
	'intent:',
])

export function validateCallback(value: string | null): URL | null {
	if (value === null || value === '') {
		return null
	}

	try {
		const url = new URL(value)

		const loopback =
			url.hostname === 'localhost' ||
			url.hostname === '[::1]' ||
			/^127\.\d+\.\d+\.\d+$/u.test(url.hostname)

		if (
			FORBIDDEN.has(url.protocol) ||
			!/^[a-z][a-z0-9+.-]*:$/u.test(url.protocol) ||
			(url.protocol === 'http:' && !loopback)
		) {
			throw new Error('Unsafe callback')
		}

		return url
	} catch {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid callback_url')
	}
}

export function callbackDestination(
	callback: URL | null,
	token: string,
	username: string,
): string | null {
	if (callback === null) {
		return null
	}

	const destination = new URL(callback)
	destination.searchParams.set('token', token)
	destination.searchParams.set('username', username)

	return destination.href
}

import { EXPORT_FORMATS } from '#/lib/exports'

import { checkCsrf, siteOrigin } from '../../csrf'
import { HttpError } from '../../http'
import { formatDate, formatUnit } from '../../i18n/format'
import { INVIDIOUS_JSON } from '../../invidious/http'
import type { User } from '../../user'
import { summarizeUserAgent } from '../tokens'
import { API_TOKEN_IDLE_MS, apiTokens } from './api-tokens'
import { callbackDestination, validateCallback } from './callback'
import { parseScopes, scopeCoversExport } from './scopes'

interface ConsentParameters {
	scopes: string[]
	callback: URL | null
	expiresAt: Date | null
}

interface ConsentView {
	parameters: ConsentParameters
	token: string | null
}

const EVERYTHING = 'your subscriptions, playlists and watch history'

const EXPORTED =
	'your subscriptions, playlists, likes and dislikes, watch history, and hidden channels and videos'

/** Whether a scope lets an app download an export, as `GET /api/v1/auth/export/<format>` checks it. */
function coversExport(scope: string): boolean {
	return Object.keys(EXPORT_FORMATS).some((format) =>
		scopeCoversExport(scope, `GET:export/${format}`),
	)
}

/**
 * A scope as the consent page words it. A wildcard over every endpoint is spelled out, since `:*`
 * tells nobody that it reads and changes the whole account. It doesn't cover the exports, which have
 * more in them, so their scope says what the file can hold. Any other scope is shown as asked.
 */
export function scopeLabel(scope: string): string {
	const [methods, endpoint] = scope.split(':')

	if (endpoint === '*') {
		return methods === ''
			? `Full access: read and change ${EVERYTHING}`
			: `${methods} on everything: ${EVERYTHING}`
	}

	return coversExport(scope)
		? `${scope}: download a copy of your library, which can include ${EXPORTED}`
		: scope
}

/** Where the token goes once approved, as the consent page names it: the callback's scheme and host, never its path or query. */
export function tokenDestination(callback: URL | null): string | null {
	if (callback === null) {
		return null
	}

	return callback.host === '' ? callback.protocol : `${callback.protocol}//${callback.host}`
}

/** When the token stops working, as the consent page says it: the date asked for, if any, and the idle limit every token has. */
export function tokenLifetime(expiresAt: Date | null): string {
	const idleDays = API_TOKEN_IDLE_MS / 86_400_000
	const idle = `after ${formatUnit(idleDays, 'day')} without use`

	if (expiresAt === null) {
		return `The token has no end date. It stops working ${idle}, or when you remove the app under Account, Security.`
	}

	const date = formatDate(expiresAt, {
		year: 'numeric',
		month: 'long',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short',
	})

	return `The token works until ${date} at the latest. It stops sooner ${idle}, or when you remove the app under Account, Security.`
}

export function consentParameters(url: URL, now = Date.now()): ConsentParameters {
	const scopes = parseScopes(url.searchParams.get('scopes') ?? ':*')
	const callback = validateCallback(url.searchParams.get('callback_url'))
	const expire = url.searchParams.get('expire')
	const seconds = expire === null ? null : Number(expire)

	if (
		seconds !== null &&
		(!/^\d+$/u.test(expire ?? '') ||
			!Number.isSafeInteger(seconds) ||
			seconds <= 0 ||
			now + seconds * 1000 > 8_640_000_000_000_000)
	) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid expire')
	}

	return { scopes, callback, expiresAt: seconds === null ? null : new Date(now + seconds * 1000) }
}

export function prepareConsent(
	request: Request,
	user: Pick<User, 'id' | 'username'>,
	issue = apiTokens.issue,
): ConsentView | Response {
	try {
		const parameters = consentParameters(new URL(request.url))

		if (request.method === 'GET') {
			return { parameters, token: null }
		}

		if (request.method !== 'POST') {
			return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } })
		}

		/* Deliberate defence in depth: the middleware enforces CSRF, but this function also issues tokens when called directly. */
		const denial = checkCsrf(request, siteOrigin(request))

		if (denial) {
			return denial
		}

		const label = `${summarizeUserAgent(request.headers.get('user-agent')) ?? 'Unknown app'} (authorized)`
		const { token } = issue(user.id, parameters.scopes, { label, expiresAt: parameters.expiresAt })
		const destination = callbackDestination(parameters.callback, token, user.username)

		return destination === null
			? { parameters, token }
			: new Response(null, {
					status: 303,
					headers: { Location: destination, 'Cache-Control': 'no-store' },
				})
	} catch (error) {
		if (error instanceof HttpError) {
			return Response.json({ error: error.message }, { ...INVIDIOUS_JSON, status: error.status })
		}

		throw error
	}
}

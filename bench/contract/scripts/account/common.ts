/* What the account script's steps share: who signs in, captured tokens and request shapes. */
import { PERF_USER, seededUserId } from '../../../lib/env'
import type { Answer } from '../../lib/requests'
import type { Json, Step } from '../../lib/script'

export const PASSWORD = PERF_USER.password

export const NEW_PASSWORD = 'a fresh contract passphrase'

/** Sessions, refresh, the password and the API tokens. */
export const DANA = { id: seededUserId(900), username: 'perf_user_900' }

/** Failed sign-ins until the account limit answers. */
export const FRED = 'perf_user_901'

/** Preferences, avatar and onboarding, signed in with a cookie as the web app is. */
export const GRACE = 'perf_user_902'

/** Deletes the account. */
export const HUGO = 'perf_user_903'

/** Changes the password. */
export const IVY = 'perf_user_904'

/** Dana's Invidious API token, inserted by `setup`. */
export const API_TOKEN = 'svt_contractAccountToken0123456789abcdefghijklm'

export const API_TOKEN_ID = 'contract-token-900'

/** A value of a JSON answer, the `value` group of `pattern`, for `Step.capture`. */
export function field(pattern: RegExp): (answer: Answer) => string | undefined {
	return (answer) => pattern.exec(answer.body)?.groups?.value
}

export const ACCESS_TOKEN = /"accessToken":"(?<value>[^"]+)"/u

export const REFRESH_TOKEN = /"refreshToken":"(?<value>[^"]+)"/u

export const SESSION_ID = /"session":\{"id":"(?<value>[^"]+)"/u

export const USER_ID = /"user":\{"id":"(?<value>[^"]+)"/u

/** What an app sign-in, registration or refresh answers with, captured under `name_*`. */
export function appSession(name: string): NonNullable<Step['capture']> {
	return {
		[`${name}_access`]: field(ACCESS_TOKEN),
		[`${name}_refresh`]: field(REFRESH_TOKEN),
		[`${name}_sid`]: field(SESSION_ID),
	}
}

/** What a refresh answers with, captured under `name_access` and `name_refresh`. */
export function rotated(name: string): NonNullable<Step['capture']> {
	return { [`${name}_access`]: field(ACCESS_TOKEN), [`${name}_refresh`]: field(REFRESH_TOKEN) }
}

/** A step sent with the captured access token as `Authorization: Bearer`. */
export function bearer(token: string, headers: Record<string, string | null> = {}): Partial<Step> {
	return { as: 'anonymous', headers: { authorization: `Bearer {{${token}}}`, ...headers } }
}

/** A step sent with the captured access token in the `at` cookie, as the web app sends it. */
export function cookie(token: string, headers: Record<string, string | null> = {}): Partial<Step> {
	return { as: 'anonymous', headers: { cookie: `at={{${token}}}`, ...headers } }
}

export interface SignIn {
	password?: string
	client?: string
}

export function signIn(
	name: string,
	username: string,
	{ password = PASSWORD, client = 'ios' }: SignIn = {},
): Step {
	return {
		name: `sign in ${username} (${name})`,
		method: 'POST',
		path: '/api/auth/sessions',
		as: 'anonymous',
		json: { username, password, client, deviceName: `${name}’s device`, appVersion: '1.4.0' },
		headers: { 'user-agent': 'SousVide/1.4.0 CFNetwork/1568.100.1 Darwin/24.0.0' },
		capture: appSession(name),
	}
}

/** A Bun route that needs a signed-in user: 200 while the token's session and user stand. */
export function bunReads(token: string, label: string): Step {
	return { name: `Bun live-count ${label}`, path: '/api/feed/live-count', ...bearer(token) }
}

/** An anonymous POST; `body` holds its `json` or `text`, and anything else the step needs. */
export function post(name: string, path: string, body: Partial<Step>): Step {
	return { name, method: 'POST', path, as: 'anonymous', ...body }
}

export const REGISTER = '/api/auth/register'

export const SIGN_IN = '/api/auth/sessions'

export const REFRESH = '/api/auth/refresh'

/** An app registration's body. */
export function registering(username: string, more: Record<string, Json> = {}): Partial<Step> {
	return { json: { username, password: NEW_PASSWORD, client: 'ios', ...more } }
}

/** An app sign-in's body. */
export function signingIn(username: string, more: Record<string, Json> = {}): Partial<Step> {
	return { json: { username, password: PASSWORD, client: 'ios', ...more } }
}

/** A refresh of the captured `token`. */
export function refreshing(token: string): Partial<Step> {
	return { json: { refreshToken: `{{${token}}}` } }
}

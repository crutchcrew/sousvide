import type { AstroCookies } from 'astro'
import { eq } from 'drizzle-orm'

import { config } from '../config'
import { db } from '../db'
import { usersTable } from '../db/schema/users'
import { toUser, type User } from '../user'
import { tokenService } from './token-service'
import { ACCESS_TTL_SECONDS, type AccessClaims, type SessionMeta } from './tokens'
import { userCache } from './user-cache'

// `__Host-` cookies must be Secure, so plain HTTP (dev, LAN) uses bare names.
const ACCESS_COOKIE = config.https ? '__Host-at' : 'at'

const REFRESH_COOKIE = config.https ? '__Host-rt' : 'rt'

const LEGACY_COOKIE = 'session'

function cookieOptions(maxAge: number) {
	return { path: '/', httpOnly: true, sameSite: 'lax', secure: config.https, maxAge } as const
}

function setAccessToken(cookies: AstroCookies, accessToken: string): void {
	cookies.set(ACCESS_COOKIE, accessToken, cookieOptions(ACCESS_TTL_SECONDS))
}

async function setAccess(cookies: AstroCookies, claims: AccessClaims): Promise<void> {
	setAccessToken(cookies, await tokenService.signAccess(claims))
}

function setRefresh(cookies: AstroCookies, token: string, expiresAt: Date): void {
	const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))
	cookies.set(REFRESH_COOKIE, token, cookieOptions(maxAge))
}

export function clearSessionCookies(cookies: AstroCookies): void {
	for (const name of [ACCESS_COOKIE, REFRESH_COOKIE]) {
		cookies.delete(name, { path: '/', secure: config.https })
	}
}

/** Creates the session row and its first access token; delivery (cookies or JSON) is the caller's. */
async function openSession(userId: string, userAgent: string | null, meta?: SessionMeta) {
	const session = tokenService.createSession(userId, userAgent, meta)
	const accessToken = await tokenService.signAccess({ sub: userId, sid: session.sessionId })

	return { ...session, accessToken }
}

/** Opens a session for the user and sets both cookies. */
export async function startSession(
	cookies: AstroCookies,
	userId: string,
	userAgent: string | null,
): Promise<void> {
	const { accessToken, refreshToken, expiresAt } = await openSession(userId, userAgent)
	setAccessToken(cookies, accessToken)
	setRefresh(cookies, refreshToken, expiresAt)
}

export interface AppSession {
	accessToken: string
	expiresIn: number
	refreshToken: string
	refreshExpiresAt: Date
	sessionId: string
}

/** Opens a session for the app. The tokens go back in the response body; no cookie is touched. */
export async function openAppSession(
	userId: string,
	userAgent: string | null,
	meta: SessionMeta,
): Promise<AppSession> {
	const { accessToken, refreshToken, expiresAt, sessionId } = await openSession(
		userId,
		userAgent,
		meta,
	)

	return {
		accessToken,
		expiresIn: ACCESS_TTL_SECONDS,
		refreshToken,
		refreshExpiresAt: expiresAt,
		sessionId,
	}
}

/** Revokes the session (when there is one) and clears both cookies. */
export function endSession(cookies: AstroCookies, sessionId: string | null): void {
	if (sessionId !== null && sessionId !== '') {
		tokenService.revokeSession(sessionId)
	}

	clearSessionCookies(cookies)
}

async function claimsFromCookies(cookies: AstroCookies): Promise<AccessClaims | null> {
	const access = cookies.get(ACCESS_COOKIE)?.value

	if (access !== undefined && access !== '') {
		const claims = await tokenService.verifyAccess(access)

		if (claims) {
			return claims
		}
	}

	const refresh = cookies.get(REFRESH_COOKIE)?.value

	if (refresh === undefined || refresh === '') {
		return null
	}

	const result = await tokenService.rotate(refresh)

	switch (result.status) {
		case 'rotated': {
			await setAccess(cookies, result.claims)
			setRefresh(cookies, result.refreshToken, result.expiresAt)

			return result.claims
		}

		case 'grace': {
			await setAccess(cookies, result.claims)

			// The browser sent a token another request already rotated. It may have cancelled that request
			// and lost the new cookie, and keeping the old one would revoke the session as reuse once this
			// access token runs out. A browser that sent the current token already has the right cookie.
			if (result.refreshToken !== undefined && result.refreshToken !== refresh) {
				setRefresh(cookies, result.refreshToken, result.expiresAt)
			}

			return result.claims
		}

		case 'reuse':
		case 'invalid': {
			clearSessionCookies(cookies)

			return null
		}

		default: {
			throw new Error('Unhandled rotate status')
		}
	}
}

export function loadUser(userId: string): User | null {
	const cached = userCache.get(userId)

	if (cached) {
		return cached
	}

	const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

	if (!row) {
		return null
	}

	const user = toUser(row)
	userCache.set(userId, user)

	return user
}

/**
 * The signed-in user for the request. A valid access token needs no database read when the user is
 * cached; otherwise the refresh cookie is rotated and the new cookies are set on `cookies`.
 */
export async function resolveSession(
	cookies: AstroCookies,
): Promise<{ user: User; sessionId: string } | null> {
	if (cookies.has(LEGACY_COOKIE)) {
		cookies.delete(LEGACY_COOKIE, { path: '/', secure: config.https })
	}

	const claims = await claimsFromCookies(cookies)

	if (!claims) {
		return null
	}

	const user = loadUser(claims.sub)

	return user ? { user, sessionId: claims.sid } : null
}

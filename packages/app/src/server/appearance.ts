import type { AstroCookies } from 'astro'

import {
	APPEARANCE_COOKIE_MAX_AGE,
	parseColorScheme,
	SCHEME_COOKIE,
	type ColorScheme,
} from '#/lib/appearance'

import { config } from './config'
import type { User } from './user'

export interface Appearance {
	scheme: ColorScheme
}

/** Readable by the client too: the switcher writes it before the account round-trip. */
function cookieOptions() {
	return {
		path: '/',
		sameSite: 'lax',
		secure: config.https,
		maxAge: APPEARANCE_COOKIE_MAX_AGE,
	} as const
}

/** The account wins when signed in; otherwise the cookie; otherwise the defaults (`system`). */
export function resolveAppearance(user: User | null, cookies: AstroCookies): Appearance {
	return {
		scheme:
			user?.preferences.colorScheme ??
			parseColorScheme(cookies.get(SCHEME_COOKIE)?.value) ??
			'system',
	}
}

export function setAppearanceCookies(cookies: AstroCookies, appearance: Partial<Appearance>): void {
	if (appearance.scheme !== undefined) {
		cookies.set(SCHEME_COOKIE, appearance.scheme, cookieOptions())
	}
}

/** Signed-in requests bring the cookie in line with the account, so sign-out keeps the look. */
export function syncAppearanceCookies(user: User | null, cookies: AstroCookies): void {
	if (user === null) {
		return
	}

	const { colorScheme } = user.preferences

	setAppearanceCookies(cookies, {
		scheme: cookies.get(SCHEME_COOKIE)?.value === colorScheme ? undefined : colorScheme,
	})
}

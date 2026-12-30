import { AsyncLocalStorage } from 'node:async_hooks'

import type { AstroCookies } from 'astro'

import { TIME_ZONE_COOKIE } from '#/lib/time-zone'

export const DEFAULT_TIME_ZONE = 'UTC'

/** The zone a cookie names, or UTC when it is missing or isn't an IANA name. */
export function resolveTimeZone(name: string | null): string {
	// Intl also takes offsets such as "+03:00", which no browser reports
	if (name === null || !/^[a-z]/iu.test(name)) {
		return DEFAULT_TIME_ZONE
	}

	try {
		return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone
	} catch {
		return DEFAULT_TIME_ZONE
	}
}

const requestTimeZone = new AsyncLocalStorage<() => string>()

/** Runs `render` in the viewer's time zone, which is only worked out when a date asks for it. */
export function withRequestTimeZone<Result>(
	cookies: Pick<AstroCookies, 'get'>,
	render: () => Result,
): Result {
	let resolved: string | undefined

	return requestTimeZone.run(() => {
		resolved ??= resolveTimeZone(cookies.get(TIME_ZONE_COOKIE)?.value ?? null)

		return resolved
	}, render)
}

/** The time zone of the request being answered; UTC outside one. */
export function getTimeZone(): string {
	return requestTimeZone.getStore()?.() ?? DEFAULT_TIME_ZONE
}

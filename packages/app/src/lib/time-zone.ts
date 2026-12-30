/** The viewer's time zone, as an IANA name. The server can't tell it from a request, so the browser writes it down. */
export const TIME_ZONE_COOKIE = 'sousvide:timezone'

const MAX_AGE = 60 * 60 * 24 * 365

/** Tells the server the browser's time zone. The page on show keeps the zone it was rendered in. */
export function rememberTimeZone(): void {
	const { timeZone } = new Intl.DateTimeFormat().resolvedOptions()
	const secure = location.protocol === 'https:' ? '; secure' : ''

	// oxlint-disable-next-line unicorn/no-document-cookie -- the Cookie Store API is missing from older browsers
	document.cookie = `${TIME_ZONE_COOKIE}=${encodeURIComponent(timeZone)}; path=/; max-age=${MAX_AGE}; samesite=lax${secure}`
}

/*
 * Whether the search fields suggest searches: the `data-search-suggestions` attribute on <html>,
 * which the server renders from the account, or from a cookie for a visitor without one.
 */

export const SUGGESTIONS_COOKIE = 'sousvide:search-suggestions'

/** One year, like the appearance cookie. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** Only `off` turns them off: without the cookie, suggestions are on. */
export function parseSuggestionsCookie(value: string | undefined): boolean {
	return value !== 'off'
}

/** Remembers the choice in this browser; the account is updated separately. */
export function writeSuggestionsCookie(enabled: boolean): void {
	const secure = location.protocol === 'https:' ? '; secure' : ''
	// oxlint-disable-next-line unicorn/no-document-cookie -- The next request has to carry it, and the async Cookie Store API cannot guarantee that.
	document.cookie = `${SUGGESTIONS_COOKIE}=${enabled ? 'on' : 'off'}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax${secure}`
}

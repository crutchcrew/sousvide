import { DEFAULT_LOCALE, type Locale } from '#/i18n/locales'

/*
 * Site paths: `/` and `/docs/install/docker` for English,
 * `/de/` and `/de/docs/install/docker` for German. The default locale has no prefix.
 */
const LOCALE_PREFIX = /^\/(?<locale>[a-z]{2})(?=\/|$)/u

export function localizedPath(locale: Locale, path: string): string {
	const rooted = path.startsWith('/') ? path : `/${path}`

	if (locale === DEFAULT_LOCALE) {
		return rooted
	}

	return rooted === '/' ? `/${locale}/` : `/${locale}${rooted}`
}

/** The same page in another locale; `path` may carry any locale's prefix. */
export function switchLocalePath(path: string, locales: readonly Locale[], target: Locale): string {
	const prefix = LOCALE_PREFIX.exec(path)?.groups?.locale
	const own = locales.find((locale) => locale !== DEFAULT_LOCALE && locale === prefix)
	const unprefixed = own === undefined ? path : path.slice(own.length + 1) || '/'

	return localizedPath(target, unprefixed.startsWith('/') ? unprefixed : `/${unprefixed}`)
}

/** The `[...locale]` route param for a locale: undefined for the default, so the path has no prefix. */
export function localeParam(locale: Locale): Locale | undefined {
	return locale === DEFAULT_LOCALE ? undefined : locale
}

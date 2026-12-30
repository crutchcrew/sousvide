import { env } from 'bun'
import { AsyncLocalStorage } from 'node:async_hooks'

import type { APIContext } from 'astro'

import { OFFERED_LOCALES } from './offered-locales'
import {
	baseLocale,
	getLocale,
	getTextDirection,
	isLocale,
	overwriteGetLocale,
	type Locale,
} from './paraglide/runtime'
import { withRequestTimeZone } from './time-zone'

export const LOCALE_COOKIE = 'sousvide:locale'

/* Region tags browsers send for Chinese, whose catalogs are named by script. */
const ALIASES = new Map([
	['zh-CN', 'zh-Hans'],
	['zh-HK', 'zh-Hant'],
	['zh-TW', 'zh-Hant'],
])

/** `E2E_LOCALES` lets the end-to-end suite try an unfinished catalog on a production build. */
const offeredLocales: readonly string[] = [
	...OFFERED_LOCALES,
	...(env.E2E_LOCALES ?? '').split(',').filter((tag) => isLocale(tag)),
]

/** Where a request can name a language, highest precedence first. */
export interface LocaleSources {
	/** `?hl=` */
	query: string | null
	/** The signed-in account's preference; null follows the browser. */
	account: string | null
	cookie: string | null
	acceptLanguage: string | null
}

/** The tag in canonical case, or null when it isn't BCP 47. */
function canonicalTag(tag: string): string | null {
	try {
		return Intl.getCanonicalLocales(tag)[0] ?? null
	} catch {
		return null
	}
}

/** The longest of `candidates` that is the tag or a shorter form of it. */
function longestMatch(tag: string, candidates: Iterable<string>): string | null {
	const [match = null] = [...candidates]
		.filter((candidate) => `${tag}-`.startsWith(`${candidate}-`))
		.toSorted((a, b) => b.length - a.length)

	return match
}

/**
 * The offered language for a tag: the tag itself, then its shorter forms, then their alias. A request can
 * send a tag thousands of subtags long, so the few known tags are compared with it, not its forms with them.
 */
function matchOffered(requested: string, offered: readonly string[]): string | null {
	const tag = canonicalTag(requested)

	if (tag === null) {
		return null
	}

	const alias = ALIASES.get(longestMatch(tag, ALIASES.keys()) ?? '')

	return longestMatch(tag, offered) ?? offered.find((locale) => locale === alias) ?? null
}

/** The tags of an `Accept-Language` header, most wanted first. */
function acceptedTags(header: string): string[] {
	return header
		.split(',')
		.map((entry) => {
			const [tag = '', ...parameters] = entry.split(';').map((part) => part.trim())
			const weight = parameters.find((parameter) => /^q=/iu.test(parameter))?.slice(2)

			return { tag, weight: weight === undefined ? 1 : Number(weight) }
		})
		.filter(({ weight }) => weight > 0 && weight <= 1)
		.toSorted((a, b) => b.weight - a.weight)
		.map(({ tag }) => tag)
}

/** The first offered language the sources name. A source naming none passes to the next; the last resort is English. */
export function resolveLocale(
	{ query, account, cookie, acceptLanguage }: LocaleSources,
	offered: readonly string[] = offeredLocales,
): string {
	const tags = [query, account, cookie, ...acceptedTags(acceptLanguage ?? '')]

	for (const tag of tags) {
		const locale = tag === null ? null : matchOffered(tag, offered)

		if (locale !== null) {
			return locale
		}
	}

	return baseLocale
}

const requestLocale = new AsyncLocalStorage<Locale>()

/* Every message call and `getLocale()` reads the language of the request it runs in. */
overwriteGetLocale(() => requestLocale.getStore() ?? baseLocale)

/** The direction of the request's language. Intl doesn't know that the mirrored test language reads right to left. */
export function textDirection(): 'ltr' | 'rtl' {
	return getLocale() === 'en-XB' ? 'rtl' : getTextDirection()
}

/** Runs `render` in the request's language and time zone, including what it streams after this returns. */
export function withRequestLocale<Result>(
	{ request, url, cookies, locals }: Pick<APIContext, 'request' | 'url' | 'cookies' | 'locals'>,
	render: () => Result,
): Result {
	// A rewrite, such as to the not-found page, runs the middleware again with a URL that lost `?hl=`
	locals.locale ??= resolveLocale({
		query: url.searchParams.get('hl'),
		account: locals.user?.preferences.language ?? null,
		cookie: cookies.get(LOCALE_COOKIE)?.value ?? null,
		acceptLanguage: request.headers.get('Accept-Language'),
	})

	return requestLocale.run(isLocale(locals.locale) ? locals.locale : baseLocale, () =>
		withRequestTimeZone(cookies, render),
	)
}

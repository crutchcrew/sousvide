import { TIME_ZONE_COOKIE } from '#/lib/time-zone'
import { withRequestLocale } from '#/server/i18n/locale'
import { cookiesStub } from '#tests/setup/astro'

/** Runs `render` as a request in `locale`, whose browser reported `timeZone`. */
export function inLocale<Result>(
	locale: string,
	render: () => Result,
	timeZone: string | null = null,
): Result {
	const request = new Request('https://video.example/')

	return withRequestLocale(
		{
			request,
			url: new URL(request.url),
			cookies: cookiesStub(timeZone === null ? {} : { [TIME_ZONE_COOKIE]: timeZone }),
			locals: { user: null, apiToken: null, sessionId: null, credential: null, locale },
		},
		render,
	)
}

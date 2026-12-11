import { getHashtagPage } from '#/features/search/server/hashtag'
import { invidiousSearch } from '#/features/search/server/search.invidious'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

/* Crystal's to_i? ignores malformed numbers instead of failing, and so does upstream's route. */
function lenientPage(url: URL): number {
	const raw = queryString(url, 'page')

	return raw !== null && /^-?\d{1,9}$/u.test(raw) ? Number(raw) : 1
}

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: {
		request: Request
		url: URL
		params: { tag?: string }
		locals: { user: User | null }
	}) => {
		try {
			const items = await getHashtagPage(ctx.params.tag ?? '', lenientPage(ctx.url))

			return Response.json(
				{ results: invidiousSearch(items, siteOrigin(ctx.request)) },
				INVIDIOUS_JSON,
			)
		} catch (error) {
			/* Upstream answers every fetch failure with 400 and the exception message. */
			return Response.json(
				{ error: error instanceof Error ? error.message : 'Bad request' },
				{ ...INVIDIOUS_JSON, status: 400 },
			)
		}
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

import { resolveSearchUrl } from '#/features/search/server/discovery'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: { url: URL; locals: { user: User | null } }) => {
		const url = ctx.url.searchParams.get('url')

		if (url === null) {
			return Response.json({ error: 'Missing URL to resolve' }, { ...INVIDIOUS_JSON, status: 400 })
		}

		const result = await resolveSearchUrl(url)

		if (result.kind === 'unknown') {
			return Response.json({ error: 'Unknown url' }, { ...INVIDIOUS_JSON, status: 400 })
		}

		if (result.kind === 'failed') {
			/* The route wrapper logs the error and answers 500, as upstream does. */
			throw result.error
		}

		return Response.json(result.result, INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

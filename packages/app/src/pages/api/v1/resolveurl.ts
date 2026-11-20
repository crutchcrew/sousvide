import { resolveSearchUrl } from '#/features/search/server/discovery'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: { url: URL; locals: { user: User | null } }) => {
		const url = ctx.url.searchParams.get('url')

		if (url === null) {
			return invidiousJson({ error: 'Missing URL to resolve' }, 400)
		}

		const result = await resolveSearchUrl(url)

		if (result.kind === 'unknown') {
			return invidiousJson({ error: 'Unknown url' }, 400)
		}

		if (result.kind === 'failed') {
			/* The route wrapper logs the error and answers 500, as upstream does. */
			throw result.error
		}

		return invidiousJson(result.result)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

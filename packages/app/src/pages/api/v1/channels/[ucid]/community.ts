import { getCommunityPage } from '#/features/search/server/community'
import { communityJson } from '#/features/search/server/community.invidious'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isChannelId } from '#/server/youtube'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: {
		request: Request
		url: URL
		params: { ucid?: string }
		locals: { user: User | null }
	}) => {
		const { ucid } = ctx.params

		if (!isChannelId(ucid)) {
			return invidiousJson({ error: 'This channel does not exist.' }, 404)
		}

		/* Our continuations are YouTube's own tokens, not upstream's re-wrapped cursors. */
		const continuation = queryString(ctx.url, 'continuation')
		const document = await getCommunityPage(ucid, continuation === '' ? null : continuation)

		return invidiousJson(communityJson(document, siteOrigin(ctx.request)))
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

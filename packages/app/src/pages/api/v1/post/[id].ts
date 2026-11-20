import { getCommunityPost, resolvePostChannel } from '#/features/search/server/community'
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
		params: { id?: string }
		locals: { user: User | null }
	}) => {
		const id = ctx.params.id ?? ''
		const given = queryString(ctx.url, 'ucid')
		const ucid = given ?? (await resolvePostChannel(id)) ?? undefined

		if (!isChannelId(ucid)) {
			return invidiousJson({ error: 'Invalid post ID' }, 400)
		}

		const document = await getCommunityPost(ucid, id)

		return invidiousJson(communityJson(document, siteOrigin(ctx.request)))
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

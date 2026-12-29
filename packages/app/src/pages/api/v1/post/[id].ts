import { getCommunityPost, resolvePostChannel } from '#/features/search/server/community'
import { communityJson } from '#/features/search/server/community.invidious'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute, type InvidiousRouteContext } from '#/server/invidious/http'
import { isChannelId } from '#/server/youtube'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: InvidiousRouteContext<'id'>) => {
		const id = ctx.params.id ?? ''
		const given = queryString(ctx.url, 'ucid')
		const ucid = given ?? (await resolvePostChannel(id)) ?? undefined

		if (!isChannelId(ucid)) {
			return Response.json({ error: 'Invalid post ID' }, { ...INVIDIOUS_JSON, status: 400 })
		}

		const document = await getCommunityPost(ucid, id)

		return Response.json(communityJson(document, siteOrigin(ctx.request)), INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

import { invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

/*
 * Upstream's `channel_comments_redirect`: the old paths of the community tab answer a 301 to it,
 * with the query kept and no body. Open, since the redirect says nothing and its target checks
 * access. The id is encoded because it goes into a header as the client sent it.
 */
export const GET = invidiousRoute(
	{ access: 'open' },
	(ctx: { url: URL; params: { ucid?: string }; locals: { user: User | null } }) =>
		new Response(null, {
			status: 301,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				Location: `/api/v1/channels/${encodeURIComponent(ctx.params.ucid ?? '')}/community${ctx.url.search}`,
			},
		}),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

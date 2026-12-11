import { getPostComments } from '#/features/comments/server/post-comments'
import { postCommentsJson } from '#/features/comments/server/post-comments.invidious'
import { resolvePostChannel } from '#/features/search/server/community'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isChannelId } from '#/server/youtube'

/* YouTube answers 404 for a post id it does not know; upstream reads any failure as an invalid id. */
async function postChannel(id: string): Promise<string | null> {
	try {
		return await resolvePostChannel(id)
	} catch {
		return null
	}
}

/*
 * Upstream reads `ucid` and fails without it; like `post/:id`, a missing one is resolved from the
 * post. A later page needs neither: its token names the post. Every page asks YouTube, so the
 * route spends the comments bucket of `comments/:id`.
 */
export const GET = invidiousRoute(
	{ access: 'instance', limit: { bucket: 'search', subject: 'user', key: 'comments' } },
	async (ctx: {
		request: Request
		url: URL
		params: { id?: string }
		locals: { user: User | null }
	}) => {
		/* HTML comment fragments are server-rendered by upstream's frontend only. */
		if ((queryString(ctx.url, 'format') ?? 'json') !== 'json') {
			return Response.json(
				{ error: 'Unsupported comments format' },
				{ ...INVIDIOUS_JSON, status: 400 },
			)
		}

		const id = ctx.params.id ?? ''
		const continuation = queryString(ctx.url, 'continuation')
		const first = continuation === null || continuation === ''
		const given = queryString(ctx.url, 'ucid')
		const ucid = given ?? (first ? await postChannel(id) : null) ?? ''

		if (first && !isChannelId(ucid)) {
			return Response.json({ error: 'Invalid post ID' }, { ...INVIDIOUS_JSON, status: 400 })
		}

		const sortBy = queryString(ctx.url, 'sort_by')?.toLowerCase()

		const document = await getPostComments(id, {
			channelId: ucid,
			continuation: first ? null : continuation,
			/* Upstream's `fetch_community_post_comments` takes `new` and `newest`; anything else is top. */
			sortBy: sortBy === 'new' || sortBy === 'newest' ? 'new' : 'top',
		})

		return Response.json(postCommentsJson(document, siteOrigin(ctx.request)), INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

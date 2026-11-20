import { commentsJson } from '#/features/comments/server/comments.invidious'
import { readComments } from '#/features/comments/server/read'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isVideoId } from '#/server/youtube'

/* The bucket of the native comments route: the search rule, in a key of its own. */
export const GET = invidiousRoute(
	{ access: 'instance', limit: { bucket: 'search', subject: 'user', key: 'comments' } },
	async (ctx: {
		request: Request
		url: URL
		params: { id?: string }
		locals: { user: User | null }
	}) => {
		const source = queryString(ctx.url, 'source') ?? 'youtube'

		if (source === 'reddit') {
			/* Reddit threads need Reddit's API, which we never call. */
			return invidiousJson({ error: 'No reddit threads found' }, 404)
		}

		/* HTML comment fragments are server-rendered by upstream's frontend only. */
		if (source !== 'youtube' || (queryString(ctx.url, 'format') ?? 'json') !== 'json') {
			return invidiousJson({ error: 'Unsupported comments source or format' }, 400)
		}

		const id = ctx.params.id ?? ''

		if (!isVideoId(id)) {
			return invidiousJson({ error: 'Comments not found.' }, 404)
		}

		const continuation = queryString(ctx.url, 'continuation')

		const document = await readComments(id, {
			continuation: continuation === '' ? null : continuation,
			sortBy: queryString(ctx.url, 'sort_by')?.toLowerCase() === 'new' ? 'new' : 'top',
		})

		return invidiousJson(commentsJson(document, siteOrigin(ctx.request)))
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

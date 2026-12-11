import type { APIRoute } from 'astro'

import { isCommentsDisabledError } from '#/features/comments/server/comments'
import {
	COMMENTS_DISABLED,
	isCommentsUpstreamFailure,
	nativeComments,
} from '#/features/comments/server/comments.native'
import { commentsCursor } from '#/features/comments/server/cursor'
import { readComments } from '#/features/comments/server/read'
import { siteOrigin } from '#/server/csrf'
import { decodeCursor } from '#/server/cursor'
import { queryEnum, queryString, route, videoIdParam } from '#/server/http'
import { youtubeRateLimited } from '#/server/native-api'

/**
 * `GET /api/watch/<id>/comments?sort=top|new&cursor=`: one page of a video's comments, or of one
 * thread's replies when `cursor` is that comment's `repliesCursor`. `sort` defaults to `top`;
 * anything else is 400, and a cursor this list did not hand out is 400 `INVALID_CURSOR`. A video
 * with comments turned off answers 200 with `commentsDisabled: true`. Rate limited in a bucket of
 * its own; 503 `RATE_LIMITED` with `Retry-After` while YouTube limits or fails a request that has
 * nothing stored to answer with. Pages come from the store (see `readComments`): YouTube is asked
 * only to import a list, extend it or refresh a stale one.
 */
export const GET: APIRoute = route.public(
	async ({ params, request, url }) => {
		const id = videoIdParam(params.id)
		const sort = queryEnum(url, 'sort', ['top', 'new'], 'top')
		const cursor = queryString(url, 'cursor')

		if (cursor !== null) {
			decodeCursor(commentsCursor(id), cursor)
		}

		try {
			const document = await readComments(id, { continuation: cursor, sortBy: sort })
			const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

			return Response.json(nativeComments(document, options))
		} catch (error) {
			if (error instanceof Error) {
				if (isCommentsDisabledError(error)) {
					return Response.json(COMMENTS_DISABLED)
				}

				if (isCommentsUpstreamFailure(error)) {
					return youtubeRateLimited()
				}
			}

			throw error
		}
	},
	{ limit: { bucket: 'search', subject: 'user', key: 'comments' } },
)

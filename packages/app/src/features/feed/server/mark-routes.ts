import type { APIRoute } from 'astro'

import { noContent, route } from '#/server/http'

interface MarkRoutes {
	PUT: APIRoute
	DELETE: APIRoute
}

/**
 * `PUT` and `DELETE` for one id of a list the viewer keeps: hidden videos and channels
 * (`/api/hidden`), and "Not interested" and "Don't recommend channel" (`/api/feed/feedback`). The
 * four pairs differ only in the id they take and the list they write, so they share this factory.
 *
 * Both methods are idempotent and answer 204. A repeated `PUT` keeps the first mark, and a `DELETE`
 * of something that was never marked is not an error. There is nothing to return: the client holds
 * the card it acted on, and `GET` lists the marks.
 */
export function markRoutes(
	idParam: (value: string | undefined) => string,
	setMark: (userId: string, id: string, on: boolean) => void,
): MarkRoutes {
	function handler(on: boolean): APIRoute {
		return route.authorized(
			'user',
			({ params, user }) => {
				setMark(user.id, idParam(params.id), on)

				return noContent()
			},
			{ noStore: true },
		)
	}

	return { PUT: handler(true), DELETE: handler(false) }
}

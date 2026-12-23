import type { APIRoute } from 'astro'

import { exportResponse } from '#/features/export/server/response'
import { route } from '#/server/http'

/**
 * `GET /api/exports/<format>`: the caller's own library, private playlists included, streamed as a
 * file to save. `types` limits it to some kinds of data, with the names and the comma-separated list
 * `POST /api/imports/auto` takes; without it the file has all the format holds. The formats are in
 * `lib/exports.ts`.
 */
export const GET: APIRoute = route.authorized(
	'user',
	({ request, params, user }) =>
		exportResponse(user.id, {
			format: params.format,
			types: new URL(request.url).searchParams.get('types'),
		}),
	{ noStore: true },
)

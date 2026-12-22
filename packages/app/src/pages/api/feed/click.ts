import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { recordClick } from '#/features/feed/server/metrics'
import { noContent, parseJson, route, videoIdParam } from '#/server/http'

const clickSchema = type({ videoId: 'string' }).onUndeclaredKey('delete')

/**
 * `POST /api/feed/click`: records a click on a home-feed video, `{ videoId }`, unless the user keeps
 * no watch history. 204 either way: a click is a signal, not a resource to answer. Called by `navigator.sendBeacon` from the home page. The
 * middleware owns the CSRF check.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const body = await parseJson(request, clickSchema, { maxBytes: 256 })

		await recordClick(user, videoIdParam(body.videoId))

		return noContent()
	},
	{ noStore: true },
)

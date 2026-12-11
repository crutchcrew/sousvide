import type { APIRoute } from 'astro'

import { publicPreferences } from '#/features/account/server'

import { parseJson, route } from '../../../server/http'
import { preferencesBody, savePreferences } from './_save-preferences'

/**
 * `PATCH /api/account/preferences` with any preference keys as JSON: merges them into the stored
 * preferences and answers all of them.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ request, user, cookies, locals }) => {
		const changes = await parseJson(request, preferencesBody, { maxBytes: 2048 })

		const preferences = await savePreferences(
			user,
			changes,
			locals.credential === 'bearer' ? null : cookies,
		)

		return Response.json(publicPreferences(preferences))
	},
	{ noStore: true },
)

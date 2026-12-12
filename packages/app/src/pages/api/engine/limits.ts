import type { APIRoute } from 'astro'

import { engineLimits } from '#/server/engine-calls'
import { route } from '#/server/http'

export const POST: APIRoute = route.public(async ({ request }) => {
	const response = await engineLimits(request)

	return response
})

import type { APIRoute } from 'astro'

import { poTokenIgnored } from '#/features/player/server/engine-reports'
import { route } from '#/server/http'

export const POST: APIRoute = route.public(async ({ request }) => {
	const response = await poTokenIgnored(request)

	return response
})

import type { APIRoute } from 'astro'

import { engineSignInAttempt } from '#/server/engine-calls'
import { route } from '#/server/http'

export const POST: APIRoute = route.public(async ({ request }) => {
	const response = await engineSignInAttempt(request)

	return response
})

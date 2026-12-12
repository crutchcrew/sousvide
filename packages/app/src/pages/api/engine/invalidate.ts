import type { APIRoute } from 'astro'

import { forgetRecommendationPool, forgetSubscriptionPool } from '#/features/feed/server/feed'
import { engineInvalidate } from '#/server/engine-calls'
import { route } from '#/server/http'

export const POST: APIRoute = route.public(async ({ request }) => {
	const response = await engineInvalidate(request, {
		forgetRecommendationPool,
		forgetSubscriptionPool,
	})

	return response
})

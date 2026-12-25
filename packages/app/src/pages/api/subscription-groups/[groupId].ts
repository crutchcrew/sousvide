import { type } from 'arktype'
import type { APIRoute } from 'astro'

import {
	deleteSubscriptionGroup,
	updateSubscriptionGroup,
} from '#/features/feed/server/subscription-groups'
import { noContent, parseJson, route } from '#/server/http'
import { BODY_LIMITS } from '#/server/limits'

const updateSchema = type({
	'name?': 'string',
	'addChannelIds?': 'string[]',
	'removeChannelIds?': 'string[]',
}).onUndeclaredKey('delete')

/**
 * `PATCH /api/subscription-groups/:groupId`: rename the group, add channels and remove channels, all
 * or nothing. 200 with the group; 404 `GROUP_NOT_FOUND`, also for another account's; otherwise as
 * the `POST`.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ params, request, user }) => {
		const body = await parseJson(request, updateSchema, {
			maxBytes: BODY_LIMITS.subscriptionGroup,
		})

		return Response.json(updateSubscriptionGroup(user.id, { ...body, id: params.groupId ?? '' }))
	},
	{ noStore: true },
)

/** `DELETE /api/subscription-groups/:groupId`: delete the group and keep its subscriptions. 204. */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ params, user }) => {
		deleteSubscriptionGroup(user.id, params.groupId ?? '')

		return noContent()
	},
	{ noStore: true },
)

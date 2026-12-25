import { type } from 'arktype'
import type { APIRoute } from 'astro'

import {
	createSubscriptionGroup,
	listSubscriptionGroups,
} from '#/features/feed/server/subscription-groups'
import { parseJson, route } from '#/server/http'
import { BODY_LIMITS } from '#/server/limits'

const createSchema = type({
	name: 'string',
	'channelIds?': 'string[]',
}).onUndeclaredKey('delete')

/** `GET /api/subscription-groups`: the caller's groups with the ids of their channels, ordered by name. */
export const GET: APIRoute = route.authorized(
	'user',
	({ user }) => Response.json({ groups: listSubscriptionGroups(user.id) }),
	{ noStore: true },
)

/**
 * `POST /api/subscription-groups`: create a group. Body `{ name, channelIds? }`. 201 with the group
 * and its `Location`; 409 `GROUP_NAME_TAKEN`; 404 `SUBSCRIPTION_NOT_FOUND` when a channel isn't a
 * subscription, and then nothing is created.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const body = await parseJson(request, createSchema, {
			maxBytes: BODY_LIMITS.subscriptionGroup,
		})

		const group = createSubscriptionGroup(user.id, body)

		return Response.json(group, {
			status: 201,
			headers: { Location: `/api/subscription-groups/${group.id}` },
		})
	},
	{ noStore: true },
)

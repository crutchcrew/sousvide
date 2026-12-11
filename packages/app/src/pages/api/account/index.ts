import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { deleteOwnAccount, updateProfile } from '#/features/account/commands'
import { publicPreferences } from '#/features/account/server'
import { noContent, parseJson, route } from '#/server/http'
import { tooManyRequests } from '#/server/limits'
import { publicUser } from '#/server/user'

/* A field left out keeps its stored value; null or an empty string clears it. */
const profileBody = type({
	'displayName?': 'string <= 200 | null',
	'email?': 'string <= 320 | null',
})
	.onUndeclaredKey('delete')
	.narrow(
		(body, ctx) =>
			body.displayName !== undefined ||
			body.email !== undefined ||
			ctx.mustBe('a displayName or an email'),
	)

const deletionBody = type({ username: 'string', password: 'string >= 1' }).onUndeclaredKey('delete')

/** `GET /api/account`: the signed-in account and its preferences. */
export const GET: APIRoute = route.authorized(
	'user',
	({ user }) =>
		Response.json({ user: publicUser(user), preferences: publicPreferences(user.preferences) }),
	{ noStore: true },
)

/** `PATCH /api/account` with `{ displayName?, email? }`: saves the profile and answers the account. */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const changes = await parseJson(request, profileBody, { maxBytes: 2048 })

		return Response.json({ user: publicUser(await updateProfile(user, changes)) })
	},
	{ noStore: true },
)

/**
 * `DELETE /api/account` with `{ username, password }`: deletes the account for good. The body is a
 * confirmation, not an id. 204 without a cookie or a redirect, for a browser session too: the
 * settings page posts its own form, which is what clears a browser's cookies.
 */
export const DELETE: APIRoute = route.authorized(
	'user',
	async ({ request, clientAddress, user }) => {
		const confirmation = await parseJson(request, deletionBody, { maxBytes: 4096 })
		const limited = await deleteOwnAccount(user, confirmation, { request, clientAddress })

		return limited === null ? noContent() : tooManyRequests(limited.retryAfter)
	},
	{ noStore: true },
)

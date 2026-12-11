import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { importAccountGravatar } from '#/features/account/commands'
import { removeAvatar, setAvatar } from '#/server/avatar'
import { noContent, parseJson, queryEnum, route } from '#/server/http'
import { BODY_LIMITS, readBodyLimited, tooManyRequests } from '#/server/limits'

const gravatarBody = type({ 'email?': 'string <= 320' }).onUndeclaredKey('delete')

const SOURCES = ['upload', 'gravatar'] as const

/**
 * `PUT /api/account/avatar`: sets a new avatar and answers `{ avatarUrl }`. A JSON body `{ email? }`
 * imports it from Gravatar (server side, rate limited); any other body is the image itself, capped
 * at 2 MB while it streams in, with the format sniffed from its bytes, so the `Content-Type` plays
 * no part beyond picking the branch. `?source=gravatar` labels bytes a client looked up from
 * Gravatar itself; no email is involved.
 */
export const PUT: APIRoute = route.authorized(
	'user',
	async ({ request, user, url }) => {
		if ((request.headers.get('content-type') ?? '').startsWith('application/json')) {
			const body = await parseJson(request, gravatarBody, { maxBytes: 2048 })
			const imported = await importAccountGravatar(user, body.email)

			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- the command returns the URL or the wait.
			return typeof imported === 'string'
				? Response.json({ avatarUrl: imported })
				: tooManyRequests(imported.retryAfter)
		}

		// It is only a label: the bytes go through the same validation and re-encoding.
		const source = queryEnum(url, 'source', SOURCES, 'upload')
		const bytes = await readBodyLimited(request, BODY_LIMITS.avatar)

		return Response.json({ avatarUrl: await setAvatar(user.id, bytes, source) })
	},
	{ noStore: true },
)

/** `GET /api/account/avatar`: `{ avatarUrl }`, null when the account has none. */
export const GET: APIRoute = route.authorized(
	'user',
	({ user }) => Response.json({ avatarUrl: user.avatarUrl }),
	{
		noStore: true,
	},
)

/** `DELETE /api/account/avatar`: removes the avatar; clients fall back to initials. */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ user }) => {
		removeAvatar(user.id)

		return noContent()
	},
	{ noStore: true },
)

import type { APIRoute } from 'astro'

import { backupStream } from '#/features/export/server/backup'
import { route } from '#/server/http'

/**
 * `GET /api/exports/sousvide`: the caller's own library as a sousvide backup, private playlists
 * included, streamed as a file to save. `POST /api/imports/auto` reads it back.
 */
export const GET: APIRoute = route.authorized(
	'user',
	({ user }) => {
		const now = new Date()
		const date = now.toISOString().slice(0, 10)

		return new Response(backupStream(user.id, now), {
			headers: {
				'Content-Type': 'application/json',
				'Content-Disposition': `attachment; filename="sousvide-backup-${date}.json"`,
			},
		})
	},
	{ noStore: true },
)

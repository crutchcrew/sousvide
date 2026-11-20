import type { APIRoute } from 'astro'

import { parseUpload, previewOf } from '#/features/import/server/file'
import { route } from '#/server/http'
import { BODY_LIMITS } from '#/server/limits'

import { withUpload } from './_upload'

/**
 * `POST /api/imports/preview` with the file as the raw body: what is in an upload, before anything is imported: the format the server recognizes from the
 * contents and how many channels, playlists and watched videos it holds. It only reads: no library
 * row is written, no feed is warmed, and the uploaded bytes are gone when it answers. The confirming
 * `POST /api/imports/auto` uploads the file again and parses it afresh, so the client's counts
 * decide nothing. An unrecognized format is a 422 `UNRECOGNIZED_FORMAT`, not a read error.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const response = await withUpload(
			{ user, request, kind: 'auto', maxBytes: BODY_LIMITS.history, reads: true },
			async (upload, signal) => {
				const parsed = await parseUpload(upload, signal)

				signal.throwIfAborted()

				return Response.json(previewOf(parsed))
			},
		)

		return response
	},
	{ noStore: true },
)

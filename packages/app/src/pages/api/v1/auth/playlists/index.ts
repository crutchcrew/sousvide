import { type } from 'arktype'

import { createPlaylist } from '#/features/library/server/library'
import { listPlaylists } from '#/features/library/server/playlist'
import {
	cleanTitle,
	invidiousPlaylist,
	invidiousTitleError,
	parsePrivacy,
} from '#/features/library/server/playlist.invidious'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { siteOrigin } from '#/server/csrf'
import { HttpError, parseJson } from '#/server/http'
import { INVIDIOUS_JSON } from '#/server/invidious/http'

const bodySchema = type({ 'title?': 'string', 'privacy?': 'string' }).onUndeclaredKey('delete')

export const GET = invidiousAuthRoute(({ user, request }) => {
	const origin = siteOrigin(request)

	return Response.json(
		listPlaylists(user).map((head) => invidiousPlaylist(head, { entries: [], offset: 0 }, origin)),
		INVIDIOUS_JSON,
	)
})

export const POST = invidiousAuthRoute(async ({ user, request }) => {
	const body = await parseJson(request, bodySchema, { maxBytes: 4096 })
	const title = body.title === undefined ? '' : cleanTitle(body.title)

	if (title.trim() === '') {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid title.')
	}

	const privacy = parsePrivacy(body.privacy)

	if (privacy === null) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid privacy setting.')
	}

	const head = await createPlaylist(user, { title, privacy }).catch(invidiousTitleError)
	const origin = siteOrigin(request)

	const response = Response.json(invidiousPlaylist(head, { entries: [], offset: 0 }, origin), {
		...INVIDIOUS_JSON,
		status: 201,
	})

	response.headers.set('Location', `${origin}/api/v1/auth/playlists/${head.id}`)

	return response
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

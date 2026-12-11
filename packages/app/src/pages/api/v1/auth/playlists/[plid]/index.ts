import { type } from 'arktype'

import {
	deletePlaylist,
	resolvePlaylist,
	updatePlaylist,
	type PlaylistUpdate,
} from '#/features/library/server/library'
import { listPlaylistEntries, PLAYLIST_PAGE_SIZE } from '#/features/library/server/playlist-entries'
import {
	cleanTitle,
	invidiousPlaylist,
	invidiousTitleError,
	parsePrivacy,
} from '#/features/library/server/playlist.invidious'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { siteOrigin } from '#/server/csrf'
import { HttpError, parseJson, queryInt } from '#/server/http'
import { INVIDIOUS_JSON } from '#/server/invidious/http'

type PlaylistUpdates = Omit<PlaylistUpdate, 'playlistId'>

const patchSchema = type({
	'title?': 'string',
	'description?': 'string',
	'privacy?': 'string',
}).onUndeclaredKey('delete')

export const GET = invidiousAuthRoute(({ user, params, request, url }) => {
	const head = resolvePlaylist(user, params.plid ?? '', { write: false })
	const page = queryInt(url, 'page', { min: 1, max: 100_000, default: 1 })
	const offset = (page - 1) * PLAYLIST_PAGE_SIZE
	const { entries } = listPlaylistEntries(head.id, { offset })

	return Response.json(
		invidiousPlaylist(head, { entries, offset }, siteOrigin(request)),
		INVIDIOUS_JSON,
	)
})

export const PATCH = invidiousAuthRoute(async ({ user, params, request }) => {
	// Refuse someone else's playlist before reading the body, as upstream does.
	resolvePlaylist(user, params.plid ?? '', { write: true })

	const body = await parseJson(request, patchSchema, { maxBytes: 16_384 })
	const updates: PlaylistUpdates = {}

	if (body.title !== undefined) {
		const title = cleanTitle(body.title)

		if (title.trim() === '') {
			throw new HttpError(400, 'BAD_REQUEST', 'Invalid title.')
		}

		updates.title = title
	}

	if (body.description !== undefined) {
		updates.description = body.description.replaceAll('\r', '')
	}

	if (body.privacy !== undefined) {
		const privacy = parsePrivacy(body.privacy)

		if (privacy === null) {
			throw new HttpError(400, 'BAD_REQUEST', 'Invalid privacy setting.')
		}

		updates.privacy = privacy
	}

	try {
		updatePlaylist(user, { playlistId: params.plid ?? '', ...updates })
	} catch (error) {
		invidiousTitleError(error)
	}

	return new Response(null, { status: 204 })
})

export const DELETE = invidiousAuthRoute(({ user, params }) => {
	deletePlaylist(user, params.plid ?? '')

	return new Response(null, { status: 204 })
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

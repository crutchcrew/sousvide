import { clearPlaylist, resolvePlaylist } from '#/features/library/server/library'
import { listPlaylistEntries } from '#/features/library/server/playlist-entries'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { queryInt } from '#/server/http'
import { INVIDIOUS_JSON } from '#/server/invidious/http'

export const GET = invidiousAuthRoute(({ user, url }) => {
	const page = queryInt(url, 'page', { min: 1, max: 100_000, default: 1 })
	const limit = queryInt(url, 'max_results', { min: 0, max: 1000, default: 40 })
	const history = resolvePlaylist(user, 'HL', { write: false })
	const { entries } = listPlaylistEntries(history.id, { offset: (page - 1) * limit, limit })

	return Response.json(
		entries.map(({ videoId }) => videoId),
		INVIDIOUS_JSON,
	)
})

export const DELETE = invidiousAuthRoute(({ user }) => {
	clearPlaylist(user, 'HL')

	return new Response(null, { status: 204 })
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

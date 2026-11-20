/* Src/invidious/routes/api/v1/misc.cr resolve_url at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

export const resolveUrlContract = type({
	'+': 'reject',
	'browseId?': 'string',
	'ucid?': 'string',
	'videoId?': 'string',
	'playlistId?': 'string',
	'startTimeSeconds?': 'number',
	'postId?': 'string',
	params: 'string | null',
	pageType: 'string',
})

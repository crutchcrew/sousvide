import { HttpError } from './http'

/**
 * A caption track's `baseUrl` as a URL. It comes from a player response, but it is fetched from this
 * server, so it must stay on YouTube's caption endpoint.
 */
export function timedtextUrl(baseUrl: string): URL {
	const url = new URL(baseUrl)

	if (
		url.protocol !== 'https:' ||
		!['www.youtube.com', 'youtube.com'].includes(url.hostname) ||
		url.pathname !== '/api/timedtext' ||
		url.port !== '' ||
		url.username !== '' ||
		url.password !== ''
	) {
		throw new HttpError(500, 'UPSTREAM', 'Invalid caption URL')
	}

	return url
}

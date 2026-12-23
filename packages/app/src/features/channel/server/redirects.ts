import { channelPath } from '#/lib/channel-path'
import { getChannelInfo } from '#/server/channel'
import { isVideoId } from '#/server/youtube'

import { resolveChannelUrl } from './resolve'

function redirect(location: string): Response {
	return new Response(null, { status: 302, headers: { Location: location } })
}

export async function channelRedirect(input: string, tab?: string, search = ''): Promise<Response> {
	if (
		tab !== undefined &&
		tab !== '' &&
		![
			'videos',
			'shorts',
			'streams',
			'playlists',
			'podcasts',
			'releases',
			'shows',
			'courses',
			'community',
			'posts',
			'search',
			'about',
		].includes(tab)
	) {
		return new Response('Not found', { status: 404 })
	}

	const id = await resolveChannelUrl(input)

	if (id === null) {
		return new Response('Not found', { status: 404 })
	}

	const { handle } = await getChannelInfo(id)

	/* YouTube's About tab is a dialog on the channel page here, and its Community tab is Posts. */
	const suffix =
		tab === undefined || tab === '' || tab === 'videos' || tab === 'about'
			? ''
			: `/${tab === 'community' ? 'posts' : tab}`

	return redirect(`${channelPath({ id, handle })}${suffix}${search}`)
}

export function embedRedirect(id: string): Response {
	return isVideoId(id)
		? redirect(`/watch?v=${encodeURIComponent(id)}`)
		: new Response('Not found', { status: 404 })
}

export function resultsRedirect(url: URL): Response {
	return redirect(
		`/search?${new URLSearchParams({ q: url.searchParams.get('search_query') ?? '' })}`,
	)
}

import type { APIRoute } from 'astro'
import { Utils } from 'youtubei.js'

import { getChannelTabPage } from '#/features/channel/server/tab-page'
import { getCommunityTab } from '#/features/search/server/community.native'
import { siteOrigin } from '#/server/csrf'
import { channelIdParam, HttpError, queryEnum, queryString, route } from '#/server/http'
import { badRequest } from '#/server/native-api'
import { nativeSearchItem, withItemProgress } from '#/server/search-item.native'

const TABS = [
	'videos',
	'shorts',
	'streams',
	'playlists',
	'releases',
	'podcasts',
	'shows',
	'courses',
	'posts',
] as const

const SORTS = ['newest', 'popular', 'oldest'] as const

/**
 * `GET /api/channels/:id/:tab?sort=&cursor=`: one page of a channel tab, `{ items, nextCursor }`.
 * `nextCursor` is null on the last page. `sort` orders the first page of `videos`, `shorts` and
 * `streams`; a cursor keeps the order it was handed out with. `posts` lists the channel's posts.
 */
export const GET: APIRoute = route.public(async ({ params, request, locals }) => {
	const id = channelIdParam(params.id)
	const url = new URL(request.url)
	const tab = TABS.find((candidate) => candidate === params.tab)

	if (tab === undefined) {
		throw badRequest('Invalid tab')
	}

	const sortBy = queryEnum(url, 'sort', SORTS, 'newest')
	const cursor = queryString(url, 'cursor')

	try {
		if (tab === 'posts') {
			return Response.json(await getCommunityTab(id, siteOrigin(request), cursor))
		}

		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
		const page = await getChannelTabPage(id, tab, { cursor, sortBy })

		return Response.json({
			items: await withItemProgress(
				locals.user,
				page.items.map((entry) => nativeSearchItem(entry, options)),
			),
			nextCursor: page.nextCursor,
		})
	} catch (error) {
		// An unknown channel is a 404, as on the channel document.
		if (error instanceof Utils.ChannelError) {
			throw new HttpError(404, 'NOT_FOUND', error.message)
		}

		throw error
	}
})

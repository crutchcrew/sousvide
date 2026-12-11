import { Utils } from 'youtubei.js'

import { siteOrigin } from '#/server/csrf'
import { HttpError, queryEnum } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isChannelId } from '#/server/youtube'

import { channelJson, channelTabJson } from './channel.invidious'
import { getChannelDocument } from './document'
import { resolveChannelUrl } from './resolve'
import { getChannelTab, type ApiChannelTab } from './tabs'

export interface ChannelApiContext {
	request: Request
	url: URL
	params: { ucid?: string }
	locals: { user: User | null }
}

export async function apiChannelId(input: string): Promise<string> {
	if (isChannelId(input)) {
		return input
	}

	const id = await resolveChannelUrl(input)

	if (id === null) {
		throw new HttpError(404, 'NOT_FOUND', 'Channel not found')
	}

	return id
}

export const channelGet = invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
	const input = ctx.params.ucid ?? ''
	const id = await apiChannelId(input)

	if (input !== id) {
		const response = Response.json(
			{ error: 'Channel is unavailable', authorId: id },
			{ ...INVIDIOUS_JSON, status: 302 },
		)

		response.headers.set('Location', `/api/v1/channels/${id}${ctx.url.search}`)

		return response
	}

	try {
		return Response.json(
			channelJson(await getChannelDocument(id), siteOrigin(ctx.request)),
			INVIDIOUS_JSON,
		)
	} catch (error) {
		if (error instanceof Utils.ChannelError) {
			throw new HttpError(404, 'NOT_FOUND', error.message)
		}

		throw error
	}
})

export function channelTabGet(tab: ApiChannelTab): typeof channelGet {
	return invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
		const sortBy = queryEnum(ctx.url, 'sort_by', ['newest', 'popular', 'oldest'], 'newest')
		const id = await apiChannelId(ctx.params.ucid ?? '')
		const continuation = ctx.url.searchParams.get('continuation') ?? undefined
		const page = await getChannelTab(id, tab, { continuation, sortBy })

		return Response.json(channelTabJson(page, tab, siteOrigin(ctx.request)), INVIDIOUS_JSON)
	})
}

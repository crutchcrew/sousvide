import type { APIRoute } from 'astro'
import { Utils } from 'youtubei.js'

import { nativeChannel } from '#/features/channel/server/channel.native'
import { getChannelDocument } from '#/features/channel/server/document'
import { resolveHandle } from '#/features/channel/server/resolve'
import { siteOrigin } from '#/server/csrf'
import { channelIdParam, HttpError, route } from '#/server/http'

/** Astro leaves the segment percent-encoded: an encoded "@" or a non-Latin handle. */
function decodedSegment(param: string | undefined): string {
	try {
		return decodeURIComponent(param ?? '')
	} catch {
		return ''
	}
}

/** A `UC…` id as is, or the id an `@handle` belongs to, so a youtube.com/@name link opens. */
async function channelId(param: string | undefined): Promise<string> {
	const handle = /^@(?<handle>[^\s/@]{1,100})$/u.exec(decodedSegment(param))?.groups?.handle

	if (handle === undefined) {
		return channelIdParam(param)
	}

	const id = await resolveHandle(handle)

	if (id === null) {
		throw new HttpError(404, 'NOT_FOUND', 'This channel does not exist.')
	}

	return id
}

/**
 * `GET /api/channels/:id`: the channel document, by `UC…` id or `@handle`. Its `tabs` name the
 * tabs the channel has, each as its path under `/api/channels/:id/`.
 */
export const GET: APIRoute = route.public(async ({ params, request }) => {
	const id = await channelId(params.id)

	try {
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		return Response.json(nativeChannel(await getChannelDocument(id), options))
	} catch (error) {
		if (error instanceof Utils.ChannelError) {
			throw new HttpError(404, 'NOT_FOUND', error.message)
		}

		throw error
	}
})

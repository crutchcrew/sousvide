import type { APIRoute } from 'astro'

import { chatFailure, loadChat, nativeChat } from '#/features/chat/server/chat'
import { siteOrigin } from '#/server/csrf'
import { decodeCursor } from '#/server/cursor'
import { HttpError, queryInt, queryString, route, videoIdParam } from '#/server/http'
import { chatCursor } from '#/server/live-chat'
import { youtubeRateLimited } from '#/server/native-api'

/** Longer than any stream YouTube archives (12 hours), with room to spare. */
const MAX_OFFSET_MS = 7 * 24 * 60 * 60_000

/**
 * `GET /api/watch/<id>/chat?cursor=&t=<ms>`: one page of a live stream's chat, or of a past one's
 * replay. The first `cursor` is `video.chat.cursor` of the watch document, the next ones are
 * `nextCursor`; without one, or with another video's, it is 400 `INVALID_CURSOR`. `t` is where the
 * viewer is in the video, which only a replay reads. Nothing is kept between requests. Rate limited
 * in a bucket of its own; 503 `RATE_LIMITED` with `Retry-After` while YouTube limits or fails us.
 */
export const GET: APIRoute = route.public(
	async ({ params, request, url }) => {
		const id = videoIdParam(params.id)
		const start = decodeCursor(chatCursor(id), queryString(url, 'cursor') ?? '')
		const offsetMs = queryInt(url, 't', { min: 0, max: MAX_OFFSET_MS, default: 0 })

		try {
			const chat = await loadChat(start, offsetMs)
			const now = Math.floor(Date.now() / 1000)
			const options = { isReplay: start.isReplay, origin: siteOrigin(request), now }

			return Response.json(nativeChat(id, chat, options))
		} catch (error) {
			const failure = error instanceof Error ? chatFailure(error) : null

			if (failure === 'busy') {
				return youtubeRateLimited()
			}

			if (failure === 'refused') {
				throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor')
			}

			throw error
		}
	},
	{ limit: { bucket: 'chat', subject: 'user' }, noStore: true },
)

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import {
	addVideo,
	moveVideo,
	removeVideo,
	resolvePlaylist,
} from '#/features/library/server/library'
import { nativePlaylistEntry } from '#/features/library/server/playlist.native'
import { isVideoId } from '#/lib/video-query'
import { likedPlaylistChanged } from '#/pages/api/playlists/_liked'
import { siteOrigin } from '#/server/csrf'
import { noContent, parseJson, playlistIdParam, route, videoIdParam } from '#/server/http'
import { tooManyRequests } from '#/server/limits'
import { limitRetryAfter } from '#/server/route-options'

const moveSchema = type({
	after: type('string | null').narrow(
		(value, ctx) => value === null || isVideoId(value) || ctx.mustBe('a video id or null'),
	),
}).onUndeclaredKey('delete')

function imageOptions(request: Request) {
	return { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
}

function target(params: Record<string, string | undefined>) {
	return {
		playlistId: playlistIdParam(params.playlistId),
		videoId: videoIdParam(params.videoId),
	}
}

/**
 * `PUT /api/playlists/:playlistId/videos/:videoId`: add the video at the top; 201 with the entry.
 * A video already in the playlist stays where it is and the answer is 200 with the entry, so a
 * client can tell a save it made from one that was there. On `LL` this is a like, and on `HL` a
 * watch: a repeat moves the video back to the top (200), it is 409 while watch history is off,
 * and it draws on the `progress` rate limit (429).
 */
export const PUT: APIRoute = route.authorized(
	'user',
	async ({ params, request, locals, user }) => {
		const video = target(params)

		/*
		 * A watch through this route spends the bucket every history write spends, as
		 * `POST /api/history/:id` did, so the playlist route is no way around that limit. The limit
		 * can't be declared on the route: it holds for `HL` alone.
		 */
		if (resolvePlaylist(user, video.playlistId, { write: true }).kind === 'history') {
			const retryAfter = limitRetryAfter({ bucket: 'progress', subject: 'user' }, { locals })

			if (retryAfter !== null) {
				return tooManyRequests(retryAfter)
			}
		}

		const written = await addVideo(user, video)

		likedPlaylistChanged(written, user)

		return Response.json(nativePlaylistEntry(written.entry, imageOptions(request)), {
			status: written.added ? 201 : 200,
		})
	},
	{ noStore: true },
)

/**
 * `PATCH /api/playlists/:playlistId/videos/:videoId`: move the video to just below `after`, or to
 * the top for null. Body `{ after: <videoId> | null }`; 200 with the entry; 400 on `HL`.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ params, request, user }) => {
		const video = target(params)

		// Refuse someone else's playlist before reading the body.
		resolvePlaylist(user, video.playlistId, { write: true })

		const { after } = await parseJson(request, moveSchema, { maxBytes: 256 })
		const { entry } = moveVideo(user, { ...video, after })

		return Response.json(nativePlaylistEntry(entry, imageOptions(request)))
	},
	{ noStore: true },
)

/** `DELETE /api/playlists/:playlistId/videos/:videoId`: remove the video; 204, also when it was not there. */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ params, user }) => {
		likedPlaylistChanged(removeVideo(user, target(params)), user)

		return noContent()
	},
	{ noStore: true },
)

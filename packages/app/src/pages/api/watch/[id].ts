import type { Protocol } from '@sousvide/player/playback'
import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { invalidateRecommendationPool } from '#/features/feed/server/feed'
import { updateViewerState } from '#/features/library/server/viewer-state'
import { WATCH_PARTS, type WatchPart, type WatchPatchResult } from '#/features/player/api'
import { watchGate } from '#/features/player/server/ticket-gate'
import { loadWatchDocument } from '#/features/player/server/watch-document'
import { RATING_VALUES } from '#/lib/rating'
import { siteOrigin } from '#/server/csrf'
import { HttpError, parseJson, queryEnum, queryString, route, videoIdParam } from '#/server/http'
import { BODY_LIMITS, tooManyRequests } from '#/server/limits'
import { youtubeRateLimited } from '#/server/native-api'

import { watchLookups } from './_lookups'

const PROTOCOLS: readonly Protocol[] = ['dash', 'sabr', 'hls']

/** `?parts=a,b`: null without the parameter (the whole document); 400 for a name that is not a part. */
function partsParam(url: URL): WatchPart[] | null {
	const raw = queryString(url, 'parts')

	if (raw === null) {
		return null
	}

	const names = new Set(raw.split(','))
	const parts = WATCH_PARTS.filter((part) => names.has(part))

	if (parts.length !== names.size) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid parts')
	}

	return parts
}

/**
 * `GET /api/watch/<id>?parts=&protocol=`: the watch document ("Watch" in the API reference). Without
 * `parts` it carries every part; with it, only the ones named, so a player refreshes
 * `?parts=playback` and a live counter polls `?parts=counts`.
 *
 * A part that fails is null with its error in `errors`, and the answer stays 200. The request
 * itself fails only for the video: 404 `VIDEO_NOT_FOUND`, 502 `UPSTREAM` when YouTube failed, and
 * 503 `RATE_LIMITED` with `Retry-After` while YouTube blocks this server. Parts the player rate
 * limit refused carry `RATE_LIMITED`, and the response a `Retry-After`.
 */
export const GET: APIRoute = route.public(
	async ({ params, request, url, locals, clientAddress }) => {
		const videoId = videoIdParam(params.id)
		const parts = partsParam(url)

		const protocol =
			queryString(url, 'protocol') === null
				? undefined
				: queryEnum(url, 'protocol', PROTOCOLS, 'dash')

		const gate = watchGate({ request, user: locals.user, clientAddress }, videoId, parts)

		const document = await loadWatchDocument(videoId, locals.user, {
			parts: parts ?? undefined,
			protocol,
			gate,
			origin: siteOrigin(request),
			lookups: watchLookups,
		})

		if (document === 'blocked') {
			return youtubeRateLimited()
		}

		if (document === 'upstream') {
			throw new HttpError(502, 'UPSTREAM', 'YouTube did not answer. Try again.')
		}

		if (document === null) {
			throw new HttpError(404, 'VIDEO_NOT_FOUND', 'Video not found')
		}

		const response = Response.json(document)

		if (gate.retryAfter !== undefined) {
			response.headers.set('Retry-After', `${gate.retryAfter}`)
		}

		return response
	},
	{ noStore: true },
)

const patchSchema = type({
	'rating?': type.enumerated(...RATING_VALUES),
	'played?': 'true',
	'progress?': 'number >= 0',
	'watched?': 'true',
}).onUndeclaredKey('delete')

/**
 * `PATCH /api/watch/<id>`: writes the viewer's state for a video. The body names any of `rating`
 * (`-1`, `0` or `1`), `played: true` (records the watch), `progress` (seconds) and
 * `watched: true`; all of them apply in one transaction (`updateViewerState`).
 *
 * Answers `{ viewer, skipped }`: the state after the write, and the fields that were not written
 * because watch history or saved positions are off. 404 `VIDEO_NOT_FOUND` for a video the server
 * does not know, and 429 when the history fields outrun the `progress` limit; a rating alone never
 * draws on it.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ params, request, user }) => {
		const videoId = videoIdParam(params.id)
		const patch = await parseJson(request, patchSchema, { maxBytes: BODY_LIMITS.progress })
		const update = await updateViewerState(user, videoId, patch)

		if (update.status === 'limited') {
			return tooManyRequests(update.retryAfter)
		}

		if (update.status === 'unknown-video') {
			throw new HttpError(404, 'VIDEO_NOT_FOUND', 'Video not found')
		}

		/*
		 * Likes seed the recommendations and dislikes filter the watched-history and subscription seeds
		 * at build time, so any change of rating rebuilds the pool. Here because the library cannot
		 * import the feed feature.
		 */
		if (update.ratingChanged) {
			invalidateRecommendationPool(user.id)
		}

		return Response.json({
			viewer: update.viewer,
			skipped: update.skipped,
		} satisfies WatchPatchResult)
	},
	{ noStore: true },
)

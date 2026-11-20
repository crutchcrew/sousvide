import { invariant } from '@crutchcrew/invariant'
import type { APIContext, APIRoute } from 'astro'

import { HttpError, route } from '#/server/http'
import { proxyImage } from '#/server/image'
import { needsSignIn } from '#/server/policy'
import { getVideoDocument } from '#/server/video-document'
import { isVideoId } from '#/server/youtube'

import { storyboardSheetUrl, videoStoryboard } from './storyboard'
import { proxyLimited, ticketDenied } from './ticket-gate'

// oxlint-disable-next-line eslint/require-unicode-regexp
const SHEET_INDEX = /^\d{1,5}$/

/** The access rules every `/player/*` route shares: sign-in in private mode, a ticket for the video in public mode. */
function playerAccess({ params, request, locals, clientAddress }: APIContext) {
	if (needsSignIn(locals.user)) {
		throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue')
	}

	const caller = { request, user: locals.user, clientAddress }
	const videoId = params.id

	if (!isVideoId(videoId)) {
		throw new HttpError(400, 'INVALID_VIDEO', 'Invalid video id')
	}

	if (ticketDenied(caller, videoId)) {
		throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue')
	}

	return { caller, videoId }
}

/** The level a video's player thumbnails come from; 404 when it has none, 502 when YouTube fails. */
async function storyboardLevel(videoId: string) {
	let level: ReturnType<typeof videoStoryboard>

	try {
		level = videoStoryboard(await getVideoDocument(videoId))
	} catch (error) {
		invariant.error(`storyboard for ${videoId} failed`, error)

		throw new HttpError(502, 'UPSTREAM', 'Storyboard unavailable')
	}

	if (level === null) {
		throw new HttpError(404, 'NOT_FOUND', 'This video has no storyboard')
	}

	return level
}

/**
 * `GET /player/<id>/storyboard/<sheet>`: one sprite sheet of the video's storyboard, fetched from YouTube
 * by the server. The upstream URL comes from the video's own spec; the client supplies only the sheet
 * index, which must be an integer below the level's sheet count (400), so no URL, host or path of the
 * client's choosing reaches the fetch. The watch document names this route as `video.storyboard.sheetUrl`,
 * next to the frames' geometry. Same access rules as the other `/player/*` routes: a ticket for
 * an anonymous visitor on a public instance, a signed-in user in private mode.
 */
export const storyboardSheet: APIRoute = route.public(async (context) => {
	const { caller, videoId } = playerAccess(context)
	const sheet = context.params.sheet ?? ''

	if (!SHEET_INDEX.test(sheet)) {
		throw new HttpError(400, 'INVALID_SHEET', 'Invalid storyboard sheet')
	}

	const limited = proxyLimited(caller)

	if (limited) {
		return limited
	}

	const upstream = storyboardSheetUrl(await storyboardLevel(videoId), Number(sheet))

	if (upstream === null) {
		throw new HttpError(400, 'INVALID_SHEET', 'Invalid storyboard sheet')
	}

	return proxyImage(upstream)
})

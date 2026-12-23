import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { reportToAislist, requireAislistReporting } from '#/server/aislist-reports'
import { getChannelUploads } from '#/server/channel'
import { setChannelBlocked } from '#/server/hidden'
import { channelIdParam, HttpError, noContent, parseJson, route, videoIdParam } from '#/server/http'
import { tooManyRequests } from '#/server/limits'
import { getVideoInfo } from '#/server/video'

const reportBody = type({
	'videoId?': 'string',
	'channelId?': 'string',
	'exclude?': 'boolean',
}).onUndeclaredKey('delete')

async function fromYoutube<T>(load: () => Promise<T>): Promise<T> {
	try {
		return await load()
	} catch (error) {
		invariant.warn('[aislist] evidence lookup failed:', error)
		throw new HttpError(502, 'UPSTREAM_ERROR', "YouTube didn't return this channel's video")
	}
}

/* The channel always comes from the video, or the video from the channel, so the evidence fits. */
async function evidence(
	body: typeof reportBody.infer,
): Promise<{ videoId: string; channelId: string }> {
	if (body.videoId !== undefined) {
		const videoId = videoIdParam(body.videoId)
		const { channelId } = await fromYoutube(async () => getVideoInfo(videoId))

		return { videoId, channelId: channelIdParam(channelId) }
	}

	const channelId = channelIdParam(body.channelId)
	const uploads = await fromYoutube(async () => getChannelUploads(channelId))
	// AiSList's reviewers have to be able to watch it.
	const newest = uploads.find((upload) => !upload.membersOnly && upload.scheduledAt === null)

	if (newest === undefined) {
		throw new HttpError(422, 'NO_VIDEOS', 'This channel has no public video to report')
	}

	return { videoId: newest.id, channelId }
}

/**
 * `POST /api/aislist/reports`: reports the channel of `videoId`, or `channelId` with its newest
 * video, to AiSList as AI-generated; `exclude` also marks it "Don't recommend channel". 204, also
 * for a channel reported before.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		requireAislistReporting()

		const body = await parseJson(request, reportBody, { maxBytes: 1024 })
		const { videoId, channelId } = await evidence(body)
		const refused = await reportToAislist({ userId: user.id, channelId, videoId })

		if (refused !== null) {
			return tooManyRequests(refused.retryAfter)
		}

		if (body.exclude === true) {
			setChannelBlocked(user.id, channelId, true)
		}

		return noContent()
	},
	{ noStore: true, limit: { bucket: 'aislistReport', subject: 'user' } },
)

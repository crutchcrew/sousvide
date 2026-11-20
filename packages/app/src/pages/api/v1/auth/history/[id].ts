import { addVideo, removeVideo } from '#/features/library/server/library'
import { isVideoId } from '#/lib/video-query'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { HttpError } from '#/server/http'

function videoId(id: string | undefined): string {
	if (id === undefined || !isVideoId(id)) {
		throw new HttpError(400, 'INVALID_VIDEO', `Invalid video id: ${id ?? ''}`)
	}

	return id
}

/*
 * History is the `HL` playlist: a watch is a video added to it, 409 while watch history is off.
 * It spends the `progress` bucket of the native history and progress writes.
 */
export const POST = invidiousAuthRoute(
	async ({ user, params }) => {
		await addVideo(user, { playlistId: 'HL', videoId: videoId(params.id) })

		return new Response(null, { status: 204 })
	},
	{ limit: { bucket: 'progress', subject: 'user' } },
)

export const DELETE = invidiousAuthRoute(({ user, params }) => {
	removeVideo(user, { playlistId: 'HL', videoId: videoId(params.id) })

	return new Response(null, { status: 204 })
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

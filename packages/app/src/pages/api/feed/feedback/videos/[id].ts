import { markRoutes } from '#/features/feed/server/mark-routes'
import { setVideoNotInterested } from '#/server/hidden'
import { videoIdParam } from '#/server/http'

/**
 * `PUT`, `DELETE /api/feed/feedback/videos/:id`: marks one video "Not interested", so the home
 * feed stops recommending it, or takes the mark back. Idempotent, 204.
 */
export const { PUT, DELETE } = markRoutes(videoIdParam, setVideoNotInterested)

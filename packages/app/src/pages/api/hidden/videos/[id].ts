import { markRoutes } from '#/features/feed/server/mark-routes'
import { setVideoHidden } from '#/server/hidden'
import { videoIdParam } from '#/server/http'

/**
 * `PUT`, `DELETE /api/hidden/videos/:id`: hides one video from the viewer's own feeds and lists,
 * or unhides it. Never a recommendation signal. Idempotent, 204.
 */
export const { PUT, DELETE } = markRoutes(videoIdParam, setVideoHidden)

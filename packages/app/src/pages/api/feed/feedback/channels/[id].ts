import { markRoutes } from '#/features/feed/server/mark-routes'
import { setChannelBlocked } from '#/server/hidden'
import { channelIdParam } from '#/server/http'

/**
 * `PUT`, `DELETE /api/feed/feedback/channels/:id`: marks one channel "Don't recommend channel", so
 * the home feed stops recommending its videos, or takes the mark back. Idempotent, 204.
 */
export const { PUT, DELETE } = markRoutes(channelIdParam, setChannelBlocked)

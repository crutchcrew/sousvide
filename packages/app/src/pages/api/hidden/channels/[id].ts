import { markRoutes } from '#/features/feed/server/mark-routes'
import { setChannelHidden } from '#/server/hidden'
import { channelIdParam } from '#/server/http'

/**
 * `PUT`, `DELETE /api/hidden/channels/:id`: hides every video of one channel from the viewer's
 * own feeds and lists, or unhides the channel. Never a recommendation signal. Idempotent, 204.
 */
export const { PUT, DELETE } = markRoutes(channelIdParam, setChannelHidden)

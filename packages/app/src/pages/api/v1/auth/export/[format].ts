import { exportResponse } from '#/features/export/server/response'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'

/*
 * Upstream has `export/invidious` only and answers bare `application/json`. Every format of
 * `lib/exports.ts` is here, each its own scope (`GET:export/<format>`), with the `types` parameter
 * and the file name of the native `GET /api/exports/<format>`.
 */
export const GET = invidiousAuthRoute(({ user, params, url }) =>
	exportResponse(user.id, { format: params.format, types: url.searchParams.get('types') }),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

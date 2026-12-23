import { exportResponse } from '#/features/export/server/response'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { scopeCoversExport } from '#/server/auth/invidious/scopes'

/*
 * Upstream has `export/invidious` only and answers bare `application/json`. Every format of
 * `lib/exports.ts` is here, with the `types` parameter and the file name of the native
 * `GET /api/exports/<format>`.
 *
 * Unlike upstream, `:*` and `GET:*` don't cover it: a token needs `GET:export/<format>` or
 * `GET:export/*`. The file can hold dislikes and hidden channels and videos, which no other
 * `/api/v1` route answers and which full access never named when users approved it.
 */
export const GET = invidiousAuthRoute(
	({ user, params, url }) =>
		exportResponse(user.id, { format: params.format, types: url.searchParams.get('types') }),
	{ covers: scopeCoversExport },
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { noContent } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'

/* Upstream's `topics` parameter pushes to a websub channel list; we don't push, so it's ignored. */
export const POST = invidiousAuthRoute(() => noContent())

/* The SSE stream is not implemented. */
export const GET = invidiousRoute({ access: 'open', noStore: true }, () =>
	Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 }),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

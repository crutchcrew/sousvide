import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'

/* Upstream's `topics` parameter pushes to a websub channel list; we don't push, so it's ignored. */
export const POST = invidiousAuthRoute(() => new Response(null, { status: 204 }))

/* The SSE stream is not implemented. */
export const GET = invidiousRoute({ access: 'open', noStore: true }, () =>
	invidiousJson({ error: 'Not found' }, 404),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

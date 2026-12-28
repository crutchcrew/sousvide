import { getPopular } from '#/features/feed/server/popular'
import { hidesAiChannels } from '#/server/aislist'
import { siteOrigin } from '#/server/csrf'
import { INVIDIOUS_JSON, invidiousRoute, type InvidiousRouteContext } from '#/server/invidious/http'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: Pick<InvidiousRouteContext, 'request' | 'url' | 'locals'>) =>
		Response.json(
			await getPopular(siteOrigin(ctx.request), {
				hideAiChannels: hidesAiChannels(ctx.locals.user),
			}),
			INVIDIOUS_JSON,
		),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

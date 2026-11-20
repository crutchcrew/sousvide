import { getPopular } from '#/features/feed/server/popular'
import { hidesAiChannels } from '#/server/aislist'
import { siteOrigin } from '#/server/csrf'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: { request: Request; url: URL; locals: { user: User | null } }) =>
		invidiousJson(
			await getPopular(siteOrigin(ctx.request), {
				hideAiChannels: hidesAiChannels(ctx.locals.user),
			}),
		),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

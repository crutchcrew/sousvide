import { apiChannelId, channelTabGet, type ChannelApiContext } from '#/features/channel/server/api'
import { channelTabJson } from '#/features/channel/server/channel.invidious'
import { getChannelTab } from '#/features/channel/server/tabs'
import { siteOrigin } from '#/server/csrf'
import { INVIDIOUS_JSON, invidiousNotFound, invidiousRoute } from '#/server/invidious/http'

type TabHandler = ReturnType<typeof channelTabGet>

/*
 * Upstream at UPSTREAM.sha has no `shows` action, but FreeTube asks for one
 * (`getInvidiousChannelShows`) and reads `{ playlists, continuation }`, sending only
 * `continuation`. A show is a playlist, so the page is serialized as the playlists tab is.
 */
const showsGet = invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
	const id = await apiChannelId(ctx.params.ucid ?? '')
	const continuation = ctx.url.searchParams.get('continuation') ?? undefined
	const page = await getChannelTab(id, 'shows', { continuation })

	return Response.json(channelTabJson(page, 'playlists', siteOrigin(ctx.request)), INVIDIOUS_JSON)
})

/*
 * Upstream's `latest` is its videos action with `sort_by` and `continuation` removed from the
 * request: always the first page, newest first.
 */
const latestGet = invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
	const id = await apiChannelId(ctx.params.ucid ?? '')
	const page = await getChannelTab(id, 'videos')

	return Response.json(channelTabJson(page, 'videos', siteOrigin(ctx.request)), INVIDIOUS_JSON)
})

/* The tab actions of upstream's `routes/api/v1/channels.cr` at UPSTREAM.sha that one loader serves. */
const TABS = new Map(
	(['videos', 'shorts', 'streams', 'playlists', 'releases', 'podcasts', 'courses'] as const).map(
		(tab): [string, TabHandler] => [tab, channelTabGet(tab)],
	),
)
	.set('shows', showsGet)
	.set('latest', latestGet)

type TabContext = ChannelApiContext & { params: { tab?: string } }

/* A tab upstream has no route for answers like any other unknown `/api/v1` path. */
export async function GET(
	ctx: TabContext,
	enabled?: boolean,
	publicMode?: boolean,
): Promise<Response> {
	const handler = TABS.get(ctx.params.tab ?? '') ?? invidiousNotFound
	const response = await handler(ctx, enabled, publicMode)

	return response
}

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'

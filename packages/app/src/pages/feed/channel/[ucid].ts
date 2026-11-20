import { getChannelUploads } from '#/server/channel'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { atomError, atomFeed, atomResponse } from '#/server/invidious/atom'
import { invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isChannelId } from '#/server/youtube'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: {
		request: Request
		url: URL
		params: { ucid?: string }
		locals: { user: User | null }
	}) => {
		const { ucid } = ctx.params

		if (!isChannelId(ucid)) {
			return atomError('Invalid channel ucid provided.', 400)
		}

		const origin = siteOrigin(ctx.request)
		const uploads = await getChannelUploads(ucid)
		const author = uploads.at(0)?.channelTitle ?? ''

		const entries = uploads.flatMap((upload) =>
			upload.uploadedAt === null
				? []
				: [
						{
							id: upload.id,
							channelId: upload.channelId,
							title: upload.title,
							author: upload.channelTitle ?? author,
							published: Math.floor(upload.uploadedAt / 1000),
							views: upload.views,
						},
					],
		)

		const feed = atomFeed({
			self: ctx.url.pathname + ctx.url.search,
			origin,
			id: `yt:channel:${ucid}`,
			idElement: { name: 'yt:channelId', value: ucid },
			title: author,
			alternate: `${origin}/channel/${ucid}`,
			author: { name: author, uri: `${origin}/channel/${ucid}` },
			query: new URLSearchParams(queryString(ctx.url, 'params') ?? ''),
			entries,
		})

		return atomResponse(feed)
	},
)

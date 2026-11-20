import { fetchChannelPage } from '#/server/channel'
import { ytimgThumbnailUrl } from '#/server/proxy-url'
import { getVideoInfo } from '#/server/video'

import { fetchChannelTab, getChannelTab, type ApiChannelTab, type ChannelTabPage } from './tabs'
import type { ChannelTab, ChannelTabData } from './types'

function supported(tab: ChannelTab): tab is ChannelTab & ApiChannelTab {
	return [
		'videos',
		'shorts',
		'streams',
		'playlists',
		'releases',
		'podcasts',
		'shows',
		'courses',
	].includes(tab)
}

async function nativeData(page: ChannelTabPage, enrich: boolean): Promise<ChannelTabData> {
	const videos = page.items.flatMap((entry) =>
		entry.kind === 'video' || entry.kind === 'shorts' ? [{ ...entry.item }] : [],
	)

	const playlists = page.items.flatMap((entry) =>
		entry.kind === 'playlist'
			? [
					{
						id: entry.item.id,
						title: entry.item.title,
						thumbnailUrl: ytimgThumbnailUrl(entry.item.thumbnailUrl),
						videoCount: String(entry.item.videoCount),
					},
				]
			: [],
	)

	if (enrich) {
		await Promise.all(
			videos.map(async (video) => {
				if (video.type === 'livestream' && video.scheduledAt === null) {
					const info = await getVideoInfo(video.id).catch(() => null)

					if (info?.isLive === true) {
						video.views = info.views || video.views
						video.startedAt = info.startedAt ?? null
					}
				}
			}),
		)
	}

	return { videos, playlists }
}

export async function getChannelTabData(id: string, tab: ChannelTab): Promise<ChannelTabData> {
	if (!supported(tab)) {
		return { videos: [], playlists: [] }
	}

	return nativeData(await getChannelTab(id, tab), true)
}

/** Refresh callers may supply an already loaded page and bypass the tab cache. */
export async function fetchChannelTabData(
	id: string,
	tab: ChannelTab,
	page?: Awaited<ReturnType<typeof fetchChannelPage>>,
): Promise<ChannelTabData> {
	if (!supported(tab)) {
		return { videos: [], playlists: [] }
	}

	const result = await fetchChannelTab(id, tab, { page: page ?? (await fetchChannelPage(id)) })

	return nativeData(result, page !== undefined)
}

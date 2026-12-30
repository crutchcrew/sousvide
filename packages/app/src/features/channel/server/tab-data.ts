import { cached } from '#/server/cache'
import { fetchChannelPage, fetchRss, type UploadKind } from '#/server/channel'
import { ytimgThumbnailUrl } from '#/server/proxy-url'
import { getVideoInfo } from '#/server/video'
import { withTimeout } from '#/server/youtube'

import { fetchChannelTab, getChannelTab, type ApiChannelTab, type ChannelTabPage } from './tabs'
import type { ChannelTab, ChannelTabData } from './types'

/** How long a tab waits for the RSS feed before it shows YouTube's rounded counts. */
const EXACT_VIEWS_TIMEOUT_MS = 1000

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
						videoCount: `${entry.item.videoCount}`,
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

function hasUploads(tab: ChannelTab): tab is ChannelTab & UploadKind {
	return ['videos', 'shorts', 'streams'].includes(tab)
}

/**
 * Exact view counts by video id for the tab's 15 newest uploads: the tab only has rounded ones
 * ("21K views"), its RSS feed has the full number. Empty when the feed is slow or down.
 */
async function exactViews(id: string, tab: UploadKind): Promise<Map<string, number>> {
	try {
		const uploads = await withTimeout(
			// oxlint-disable-next-line typescript/promise-function-async -- `cached` takes the promise itself
			cached(`channel:rss:${id}:${tab}`, 900_000, () => fetchRss(id, tab)),
			EXACT_VIEWS_TIMEOUT_MS,
		)

		// A feed entry without a count reads as 0
		return new Map(
			uploads.filter(({ views }) => views > 0).map((upload) => [upload.id, upload.views]),
		)
	} catch {
		return new Map()
	}
}

export async function getChannelTabData(id: string, tab: ChannelTab): Promise<ChannelTabData> {
	if (!supported(tab)) {
		return { videos: [], playlists: [] }
	}

	if (!hasUploads(tab)) {
		return nativeData(await getChannelTab(id, tab), true)
	}

	const [page, exact] = await Promise.all([getChannelTab(id, tab), exactViews(id, tab)])
	const data = await nativeData(page, true)

	// `nativeData` copied the items out of the tab cache, so updating them in place is safe
	for (const video of data.videos) {
		// A card on air can show `views` as its viewers, which the feed doesn't have
		if (video.type !== 'livestream') {
			video.views = exact.get(video.id) ?? video.views
		}
	}

	return data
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

import { YTNodes, type Helpers } from 'youtubei.js'

import { cached } from '#/server/cache'
import { browse, getChannelInfo, getChannelPage, readHeader } from '#/server/channel'
import { parseViewCount } from '#/server/youtube'

import { parseAbout, type YTNodeLike } from './about'
import type { ChannelAbout, ChannelProfile } from './types'

const HOUR = 3_600_000

export function channelVerified(header: Helpers.YTNode | null | undefined): boolean {
	if (header?.is(YTNodes.C4TabbedHeader) === true) {
		return header.author.is_verified === true || header.author.is_verified_artist === true
	}

	if (header?.is(YTNodes.PageHeader) === true) {
		// 2026-11-09: the check mark is an attachment on the title (`CHECK_CIRCLE_FILLED`), not a row badge.
		const titleVerified = (header.content?.title?.text.runs ?? []).some(
			(run) => 'attachment' in run && /CHECK_CIRCLE|VERIFIED/u.test(JSON.stringify(run.attachment)),
		)

		return (
			titleVerified ||
			(header.content?.metadata?.metadata_rows
				.flatMap((row) => row.badges)
				.some((badge) =>
					/verified|official artist/iu.test(`${badge.style} ${badge.accessibility_label}`),
				) ??
				false)
		)
	}

	return false
}

/**
 * The channel's keywords as a list. YouTube sends one string with quoted phrases
 * (`blender "Blender Foundation" 3d`), though youtubei.js types it as `string[]`.
 */
export function channelTags(keywords: string | string[]): string[] {
	if (Array.isArray(keywords)) {
		return keywords
	}

	return (keywords.match(/"[^"]*"|\S+/gu) ?? []).flatMap((token) => {
		const keyword = token.replaceAll('"', '').trim()

		return keyword === '' ? [] : [keyword]
	})
}

/**
 * Full channel profile for the channel page. Reads the page header defensively: modern channels
 * use `PageHeader` (view models), older ones `C4TabbedHeader`; other variants yield no extras.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function getChannelProfile(id: string): Promise<ChannelProfile> {
	return cached(`channel:profile:${id}`, HOUR, async () => {
		const [info, page] = await Promise.all([getChannelInfo(id), getChannelPage(id)])
		const { header, metadata } = page

		const { bannerImages, subscribersText, videosText } = readHeader(header)

		const banner = bannerImages?.reduce<{ url: string; width: number } | null>(
			(best, image) => (image.url && (!best || image.width > best.width) ? image : best),
			null,
		)

		let about: ChannelAbout | null = null

		try {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/promise-function-async, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
			about = parseAbout((await browse(() => page.getAbout())) as unknown as YTNodeLike)
		} catch {
			// About is best-effort; a failed request must not break the page.
		}

		return {
			...info,
			verified: channelVerified(header),
			tags: channelTags(metadata.keywords ?? []),
			hasCourses: page.has_courses,
			isFamilyFriendly: metadata.is_family_safe ?? true,
			allowedRegions: metadata.available_countries ?? [],
			bannerUrl: banner?.url ?? null,
			description: (metadata.description ?? '').trim(),
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			subscribers: subscribersText ? parseViewCount(subscribersText) : null,
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			videos: videosText ? parseViewCount(videosText) : null,
			hasVideos: page.has_videos,
			hasStreams: page.has_live_streams,
			hasShorts: page.has_shorts,
			hasPlaylists: page.has_playlists,
			hasPodcasts: page.has_podcasts,
			hasReleases: page.has_releases,
			hasShows: page.has_shows,
			hasPosts: page.has_community,
			hasSearch: page.has_search,
			about,
		}
	})
}

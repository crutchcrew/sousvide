import type { VideoCardData } from '#/lib/video-card'
import type { ChannelInfo, Upload } from '#/server/channel'
import type { channelsTable, videosTable } from '#/server/db/schema/youtube'
import type { PlaylistVideoRow } from '#/server/library'
import { userPictureUrl } from '#/server/proxy-url'
import {
	parseDuration,
	parseRelativeDate,
	parseViewCount,
	type LockupVideo,
} from '#/server/youtube'

type VideoRow = typeof videosTable.$inferSelect

type ChannelRow = typeof channelsTable.$inferSelect

/** Maps an RSS/InnerTube Upload with its resolved ChannelInfo to VideoCardData. */
export function fromUpload(upload: Upload, channel: ChannelInfo): VideoCardData {
	return {
		id: upload.id,
		title: upload.title,
		type: upload.type,
		duration: upload.durationSeconds,
		views: upload.views,
		publishedAt: upload.uploadedAt,
		scheduledAt: upload.scheduledAt,
		startedAt: upload.startedAt ?? null,
		membersOnly: upload.membersOnly,
		channel: {
			id: channel.id,
			handle: channel.handle,
			displayName: channel.displayName,
			avatarUrl: userPictureUrl(channel.avatarUrl),
		},
	}
}

/** Maps a LockupVideo (channel tabs, watch-next / related-videos feed) to VideoCardData. */
export function fromLockupVideo(video: LockupVideo): VideoCardData {
	return {
		id: video.id,
		title: video.title,
		type: video.type,
		duration: video.durationSeconds,
		views: video.views,
		publishedAt: video.uploadedAt,
		scheduledAt: video.scheduledAt,
		startedAt: null,
		membersOnly: video.membersOnly,
		channel: {
			id: video.channelId,
			handle: video.channelHandle,
			displayName: video.channelName ?? '',
			avatarUrl: userPictureUrl(video.avatarUrl),
		},
	}
}

/** Maps a PlaylistVideoRow (from library queries) to VideoCardData. */
export function fromPlaylistVideoRow(row: PlaylistVideoRow): VideoCardData {
	return {
		id: row.videoId,
		progress: row.progress,
		title: row.title ?? '',
		type: row.type,
		duration: row.duration ?? null,
		views: row.views ?? 0,
		publishedAt: row.publishedAt?.getTime() ?? null,
		scheduledAt: row.scheduledAt?.getTime() ?? null,
		startedAt: null,
		membersOnly: row.membersOnly,
		channel: {
			id: row.channelId ?? null,
			handle: null,
			displayName: row.channelTitle ?? '',
			avatarUrl: null,
		},
	}
}

/** Maps a DB videos row with its optional channels row to VideoCardData. */
export function fromDbRow(video: VideoRow, channel?: ChannelRow): VideoCardData {
	return {
		id: video.id,
		title: video.title ?? '',
		type: video.type,
		duration: video.duration ?? null,
		views: video.views ?? 0,
		publishedAt: video.publishedAt?.getTime() ?? null,
		scheduledAt: video.scheduledAt?.getTime() ?? null,
		startedAt: video.startedAt?.getTime() ?? null,
		membersOnly: video.membersOnly,
		channel: {
			id: channel?.id ?? video.channelId ?? null,
			handle: channel?.handle ?? null,
			displayName: channel?.title ?? '',
			avatarUrl: userPictureUrl(channel?.avatarUrl),
		},
	}
}

/**
 * Maps a search `Video` node (inline search result renderer) to the shared LockupVideo shape,
 * then converts it to VideoCardData. Returns null for unrecognised or invalid nodes.
 */
// oxlint-disable-next-line eslint/complexity
export function parseVideoRenderer(
	// oxlint-disable-next-line typescript/no-explicit-any, typescript/explicit-module-boundary-types
	node: any,
	opts?: { now?: number },
): VideoCardData | null {
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (node?.type !== 'Video') {
		return null
	}

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const id: string = node.video_id ?? ''

	if (!id) {
		return null
	}

	const now = opts?.now ?? Date.now()
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	const isLive: boolean = node.is_live === true
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const upcoming: Date | undefined = node.upcoming instanceof Date ? node.upcoming : undefined
	const scheduledAt = upcoming ? upcoming.getTime() : null

	// Handle from author endpoint metadata URL, e.g. "/@LinusTechTips" → "LinusTechTips"
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const metaUrl: string = node.author?.endpoint?.metadata?.url ?? ''
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const channelHandle = /^\/@([^/?#]+)/.exec(metaUrl)?.[1] ?? null

	const lockup: LockupVideo = {
		id,
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		title: node.title?.text ?? node.title?.toString?.() ?? '',
		type: isLive ? 'livestream' : 'video',
		membersOnly: false,
		// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		durationSeconds: parseDuration(node.length_text?.text ?? node.length_text?.toString?.() ?? ''),
		scheduledAt,
		// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		views: parseViewCount(node.short_view_count?.text ?? node.short_view_count?.toString?.() ?? ''),
		// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		uploadedAt: parseRelativeDate(node.published?.text ?? node.published?.toString?.() ?? '', now),
		// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		channelId: (node.author?.id as string | null) ?? null,
		// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		channelName: (node.author?.name as string | null) ?? null,
		channelHandle,
		// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		avatarUrl: (node.author?.thumbnails?.[0]?.url as string | null) ?? null,
	}

	return fromLockupVideo(lockup)
}

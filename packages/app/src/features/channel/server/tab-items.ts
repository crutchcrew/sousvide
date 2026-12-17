import { type } from 'arktype'
import { YTNodes, type Helpers } from 'youtubei.js'

import type { ChannelInfo } from '#/server/channel'
import type { SearchItem, SearchPlaylistData } from '#/server/invidious/search-types'
import { lockupPlaylistThumbnail, playlistThumbnailView } from '#/server/playlist-thumbnail'
import { fromLockupVideo, parseVideoRenderer } from '#/server/video-card'
import { isChannelId, parseLockup, parseViewCount } from '#/server/youtube'

/* A byline without a channel link (courses parse as "N/A") stays blank for `withTabAuthor` to fill. */
function playlistData(node: YTNodes.Playlist | YTNodes.GridPlaylist): SearchPlaylistData {
	const { author } = node
	const linked = author !== undefined && 'id' in author && isChannelId(author.id)

	return {
		id: node.id,
		title: node.title.toString(),
		thumbnailUrl: node.thumbnails[0]?.url ?? null,
		author: linked ? author.name : '',
		authorId: linked ? author.id : '',
		verified: author !== undefined && 'is_verified' in author && author.is_verified === true,
		videoCount: parseViewCount(
			node.video_count.text ?? ('video_count_short' in node ? node.video_count_short.text : ''),
		),
		videos: [],
	}
}

const authorEndpointPayload = type({ 'browseId?': 'string', 'canonicalBaseUrl?': 'string' })

function endpointPath(url: string | undefined): string {
	if (url === undefined) {
		return ''
	}

	try {
		return decodeURIComponent(new URL(url, 'https://www.youtube.com').pathname)
	} catch {
		return ''
	}
}

function authorIdentity(endpoint: YTNodes.NavigationEndpoint, path: string) {
	const result = authorEndpointPayload(endpoint.payload)
	const payload = result instanceof type.errors ? {} : result

	const channelId = isChannelId(payload.browseId)
		? payload.browseId
		: /^\/channel\/(?<id>UC[^/]+)\/?$/u.exec(path)?.groups?.id

	const handlePath = path.startsWith('/@') ? path : endpointPath(payload.canonicalBaseUrl)
	const handle = /^\/@(?<handle>[^/]+)\/?$/u.exec(handlePath)?.groups?.handle

	return { channelId, handle }
}

function playlistAuthor(node: YTNodes.LockupView, owner: ChannelInfo | undefined) {
	const parts = (node.metadata?.metadata?.metadata_rows ?? []).flatMap(
		(row) => row.metadata_parts ?? [],
	)

	for (const part of parts) {
		const endpoint = part.text?.endpoint

		if (endpoint === undefined) {
			continue
		}

		const path = endpointPath(endpoint.metadata.url)

		if (/^\/(?:playlist|watch)\/?$/u.test(path)) {
			continue
		}

		const { channelId, handle } = authorIdentity(endpoint, path)

		if (
			owner !== undefined &&
			(channelId === owner.id ||
				(handle !== undefined &&
					owner.handle !== null &&
					handle.toLowerCase() === owner.handle.toLowerCase()))
		) {
			return { author: owner.displayName, authorId: owner.id }
		}

		if (channelId !== undefined || handle !== undefined) {
			const text = part.text?.toString() ?? ''

			return {
				author: text.toLowerCase() === node.content_type.toLowerCase() ? '' : text,
				authorId: channelId ?? '',
			}
		}
	}

	return { author: '', authorId: '' }
}

function playlistCount(
	badge: string | undefined,
	parts: YTNodes.ContentMetadataView['metadata_rows'][number]['metadata_parts'],
): number {
	const text = parts
		?.find((part) => /videos?/iu.test(part.text?.toString() ?? ''))
		?.text?.toString()

	return parseViewCount(badge ?? text)
}

function lockupPlaylist(
	node: YTNodes.LockupView,
	id: string,
	owner?: ChannelInfo,
): SearchPlaylistData {
	const thumbnail = playlistThumbnailView(node)

	const parts = (node.metadata?.metadata?.metadata_rows ?? []).flatMap(
		(row) => row.metadata_parts ?? [],
	)

	const author = playlistAuthor(node, owner)

	const badgeCount = thumbnail?.overlays
		.filterType(YTNodes.ThumbnailOverlayBadgeView, YTNodes.ThumbnailBottomOverlayView)
		.flatMap((overlay) => overlay.badges)
		.find((badge) => /\d/u.test(badge.text))?.text

	const count = playlistCount(badgeCount, parts)

	return {
		id,
		title: node.metadata?.title?.toString() ?? '',
		thumbnailUrl: lockupPlaylistThumbnail(node),
		...author,
		verified: false,
		videoCount: count,
		videos: [],
	}
}

/* Releases, podcasts, shows and courses list albums, podcasts, shows and courses as playlist lockups. */
const PLAYLIST_LOCKUPS = new Set(['PLAYLIST', 'ALBUM', 'PODCAST', 'SHOW', 'COURSE'])

function isPlaylistLockup(node: Helpers.YTNode): node is YTNodes.LockupView {
	return node.is(YTNodes.LockupView) && PLAYLIST_LOCKUPS.has(node.content_type)
}

const showEndpointPayload = type({ 'playlistId?': 'string', 'browseId?': 'string' })

function showPlaylistId(node: YTNodes.GridShow): string {
	const result = showEndpointPayload(node.endpoint.payload)

	if (result instanceof type.errors) {
		return ''
	}

	return result.playlistId ?? result.browseId?.replace(/^VL/u, '') ?? ''
}

function showData(node: YTNodes.GridShow, id: string): SearchPlaylistData {
	const linked = isChannelId(node.author.id)

	return {
		id,
		title: node.title.toString(),
		thumbnailUrl: node.thumbnail_renderer?.thumbnail[0]?.url ?? null,
		author: linked ? node.author.name : '',
		authorId: linked ? node.author.id : '',
		verified: linked && node.author.is_verified === true,
		/* The overlay reads "5 episodes"; each episode is a video of the playlist. */
		videoCount: parseViewCount(node.thumbnail_overlays[0]?.text?.toString()),
		videos: [],
	}
}

function parseTabItem(node: Helpers.YTNode, streams: boolean, owner?: ChannelInfo): SearchItem[] {
	if (node.is(YTNodes.Playlist, YTNodes.GridPlaylist)) {
		return [{ kind: 'playlist', item: playlistData(node) }]
	}

	if (node.is(YTNodes.GridShow)) {
		const id = showPlaylistId(node)

		return id === '' ? [] : [{ kind: 'playlist', item: showData(node, id) }]
	}

	if (isPlaylistLockup(node)) {
		const id = node.content_id ?? ''

		return id === '' ? [] : [{ kind: 'playlist', item: lockupPlaylist(node, id, owner) }]
	}

	const card = parseVideoRenderer(node)

	if (card) {
		return [{ kind: 'video', item: card }]
	}

	const lockup = parseLockup(node, { fromStreamsTab: streams })

	return lockup
		? [{ kind: lockup.type === 'short' ? 'shorts' : 'video', item: fromLockupVideo(lockup) }]
		: []
}

export function channelTabItem(
	node: Helpers.YTNode,
	streams: boolean,
	owner?: ChannelInfo,
): SearchItem[] {
	const entries = parseTabItem(node, streams, owner)

	if (owner === undefined || isPlaylistLockup(node)) {
		return entries
	}

	return entries.map((entry) => withTabAuthor(entry, owner))
}

export function withTabAuthor(entry: SearchItem, owner: ChannelInfo): SearchItem {
	if (entry.kind === 'video' || entry.kind === 'shorts') {
		const author = entry.item.channel
		/* The owner's handle and avatar fill in only for the owner: a collaborator keeps its own id without them. */
		const ownChannel = author.id === null || author.id === owner.id

		return {
			...entry,
			item: {
				...entry.item,
				channel: {
					id: author.id ?? owner.id,
					handle: author.handle ?? (ownChannel ? owner.handle : null),
					displayName: author.displayName || owner.displayName,
					avatarUrl: author.avatarUrl ?? (ownChannel ? owner.avatarUrl : null),
				},
			},
		}
	}

	/* A release's byline reads "Taylor Swift · Album"; the owner's name replaces it. */
	if (
		entry.kind === 'playlist' &&
		(entry.item.authorId === '' || entry.item.authorId === owner.id)
	) {
		return {
			...entry,
			item: { ...entry.item, authorId: owner.id, author: owner.displayName || entry.item.author },
		}
	}

	return entry
}

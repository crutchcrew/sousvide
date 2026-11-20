import { Utils, YTNodes, type YT } from 'youtubei.js'

import type { VideoCardData } from '#/lib/video-card'
import { recordYoutubeRequest } from '#/server/cache'
import { guard } from '#/server/upstream'
import { fromLockupVideo } from '#/server/video-card'
import { parseLockup, withTimeout, youtube, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

export interface YoutubePlaylistHeader {
	title: string
	author: string
	videoCount: number
}

export interface YoutubePlaylistResult {
	header: YoutubePlaylistHeader
	videos: VideoCardData[]
}

/**
 * Thrown when the playlist is not found, private, or deleted.
 * The page maps this to a 404.
 */
export class PlaylistNotFoundError extends Error {
	public name = 'PlaylistNotFoundError'

	public constructor(id: string) {
		super(`playlist not found: ${id}`)
	}
}

export type FetchPlaylist = (id: string) => Promise<InstanceType<typeof YT.Playlist>>

export type FetchNext = (
	playlist: InstanceType<typeof YT.Playlist>,
) => Promise<InstanceType<typeof YT.Playlist>>

/** The YouTube calls of a playlist loader, injectable so a spec runs without the network. */
export interface YoutubePlaylistDeps {
	fetchPlaylist?: FetchPlaylist
	fetchNext?: FetchNext
}

// oxlint-disable-next-line typescript/promise-function-async
function fetchPlaylistFromYoutube(playlistId: string): Promise<InstanceType<typeof YT.Playlist>> {
	return guard(
		'innertube-browse',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(
				// oxlint-disable-next-line unicorn/no-await-expression-member
				(async () => (await youtube()).getPlaylist(playlistId))(),
				YOUTUBE_DEFAULT_TIMEOUT_MS,
			)
		},
		{ retry: true },
	)
}

/** The next 100 items of a playlist. */
// oxlint-disable-next-line typescript/promise-function-async
export function fetchNextFromYoutube(
	playlist: InstanceType<typeof YT.Playlist>,
): Promise<InstanceType<typeof YT.Playlist>> {
	return guard(
		'innertube-browse',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(playlist.getContinuation(), YOUTUBE_DEFAULT_TIMEOUT_MS)
		},
		{ retry: true },
	)
}

/**
 * Fetches a YouTube playlist's first page and throws `PlaylistNotFoundError` when YouTube's response
 * carries an ERROR-type Alert (the locale-independent signal for deleted / private / missing
 * playlists) or has neither a title nor items. Other failures (network, bot-check) propagate.
 */
export async function loadYoutubePlaylist(
	id: string,
	fetchPlaylist: FetchPlaylist = fetchPlaylistFromYoutube,
): Promise<InstanceType<typeof YT.Playlist>> {
	try {
		const playlist = await fetchPlaylist(id)

		// Some deleted/unknown playlists pass through with no title and no items.
		if ((playlist.info.title ?? '') === '' && playlist.items.length === 0) {
			throw new PlaylistNotFoundError(id)
		}

		return playlist
	} catch (error: unknown) {
		// The Playlist constructor throws InnertubeError(alert.text, alert) for an ERROR-type Alert.
		if (
			error instanceof Utils.InnertubeError &&
			error.info instanceof YTNodes.Alert &&
			error.info.alert_type === 'ERROR'
		) {
			throw new PlaylistNotFoundError(id)
		}

		throw error
	}
}

/**
 * Fetches a YouTube playlist by id and returns the header and first ~100 items.
 * `opts.fetchPlaylist` is injectable for testing without network access.
 */
export async function getYoutubePlaylist(
	id: string,
	opts?: { fetchPlaylist?: FetchPlaylist },
): Promise<YoutubePlaylistResult> {
	const playlist = await loadYoutubePlaylist(id, opts?.fetchPlaylist)
	const title = playlist.info.title ?? ''

	// `author` can be undefined when neither secondary_info nor header is present
	// oxlint-disable-next-line typescript/no-unnecessary-condition
	const author = playlist.info.author?.name ?? ''
	// oxlint-disable-next-line unicorn/prefer-number-coercion
	const videoCount = Number.parseInt(playlist.info.total_items, 10) || 0

	const header: YoutubePlaylistHeader = { title: title || id, author, videoCount }

	const videos: VideoCardData[] = []

	for (const item of playlist.items) {
		const card = playlistItemCard(item)

		if (card) {
			videos.push(card)
		}

		if (videos.length >= 100) {
			break
		}
	}

	return { header, videos }
}

/**
 * The video id of one playlist feed item, playable or not; null for anything that is not a video.
 * YouTube lists a playlist's videos as `PlaylistVideo` or, since 2026-11, as lockups.
 */
export function playlistItemVideoId(
	item: InstanceType<typeof YT.Playlist>['items'][number],
): string | null {
	if (item.is(YTNodes.PlaylistVideo)) {
		return item.id === '' ? null : item.id
	}

	if (item.is(YTNodes.LockupView) || item.is(YTNodes.ShortsLockupView)) {
		return parseLockup(item)?.id ?? null
	}

	return null
}

/**
 * The title of a YouTube playlist (its id when it has none) and the ids of its first `limit`
 * videos in playlist order, playable or not, paging through the continuations. Throws
 * `PlaylistNotFoundError`.
 */
export async function listYoutubePlaylistVideoIds(
	id: string,
	limit: number,
	{ fetchPlaylist, fetchNext = fetchNextFromYoutube }: YoutubePlaylistDeps = {},
): Promise<{ title: string; videoIds: string[] }> {
	let page = await loadYoutubePlaylist(id, fetchPlaylist)
	const named = (page.info.title ?? '').trim()
	const title = named === '' ? id : named
	const videoIds: string[] = []

	for (;;) {
		for (const item of page.items) {
			const videoId = playlistItemVideoId(item)

			if (videoId !== null && videoIds.length < limit) {
				videoIds.push(videoId)
			}
		}

		if (videoIds.length >= limit || !page.has_continuation) {
			return { title, videoIds }
		}

		// oxlint-disable-next-line eslint/no-await-in-loop -- Pages form a chain: each needs the previous one.
		page = await fetchNext(page)
	}
}

/** Maps one playlist feed item to a card; null for unplayable or unsupported items. */
export function playlistItemCard(
	item: InstanceType<typeof YT.Playlist>['items'][number],
): VideoCardData | null {
	if (item.is(YTNodes.PlaylistVideo)) {
		const pv = item

		if (!pv.id || !pv.is_playable) {
			return null
		}

		const isLive = pv.is_live
		const isUpcoming = pv.is_upcoming

		return {
			id: pv.id,
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			title: pv.title?.toString() ?? '',
			type: isLive ? 'livestream' : 'video',
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			duration: isLive || isUpcoming ? null : (pv.duration?.seconds ?? null),
			views: 0,
			publishedAt: null,
			scheduledAt: isUpcoming && pv.upcoming ? pv.upcoming.getTime() : null,
			startedAt: null,
			membersOnly: false,
			channel: {
				// oxlint-disable-next-line typescript/no-unnecessary-condition
				id: pv.author?.id ?? null,
				handle: null,
				// oxlint-disable-next-line typescript/no-unnecessary-condition
				displayName: pv.author?.name ?? '',
				avatarUrl: null,
			},
		}
	}

	if (item.is(YTNodes.LockupView) || item.is(YTNodes.ShortsLockupView)) {
		const lockupVideo = parseLockup(item)

		return lockupVideo ? fromLockupVideo(lockupVideo) : null
	}

	return null
}

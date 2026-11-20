import { invariant } from '@crutchcrew/invariant'
import { YTNodes } from 'youtubei.js'

import type { VideoCardData } from '#/lib/video-card'
import { recordYoutubeRequest } from '#/server/cache'
import { guard } from '#/server/upstream'
import { fromLockupVideo, parseVideoRenderer } from '#/server/video-card'
import { parseLockup, withTimeout, youtube, YOUTUBE_SEARCH_TIMEOUT_MS } from '#/server/youtube'

import { searchFilters, type SearchType } from '../types'
import { parseSearchChannel, type SearchChannelResult } from './channel'
import { parseSearchPlaylist, type SearchPlaylistResult } from './playlist'

export interface SearchPage {
	channels: SearchChannelResult[]
	playlists: SearchPlaylistResult[]
	videos: VideoCardData[]
	/** Opaque cursor for the next page; null on the last page. */
	nextCursor: string | null
}

/**
 * Extracts the body continuation token from a search memo, filtering out header-level continuations.
 */
function extractContinuationToken(
	// oxlint-disable-next-line typescript/no-explicit-any
	memo: any,
	// oxlint-disable-next-line typescript/no-explicit-any
	headerMemo?: any,
): string | null {
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
	const all = memo.getType(YTNodes.ContinuationItem)
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/strict-boolean-expressions
	const headerItems = headerMemo ? headerMemo.getType(YTNodes.ContinuationItem) : []

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
	const body = all.find(
		// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/strict-boolean-expressions
		(c: any) => !headerItems.includes(c),
	)

	// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-return
	return body?.endpoint?.payload?.token ?? null
}

/**
 * Maps raw parsed items from a memo to SearchPage content (channels + video cards).
 */
function parseSearchMemoItems(
	items: {
		// oxlint-disable-next-line typescript/no-explicit-any
		videos: any[]
		// oxlint-disable-next-line typescript/no-explicit-any
		channels: any[]
		// oxlint-disable-next-line typescript/no-explicit-any
		lockups: any[]
	},
	opts?: { now?: number; type?: SearchType | null },
): { channels: SearchChannelResult[]; playlists: SearchPlaylistResult[]; videos: VideoCardData[] } {
	const channels: SearchChannelResult[] = items.channels
		.map((c) => parseSearchChannel(c))
		.filter((c): c is SearchChannelResult => c !== null)

	const videos: VideoCardData[] = [
		...items.videos.flatMap((v) => {
			const card = parseVideoRenderer(v, opts)

			return card ? [card] : []
		}),
		...items.lockups.flatMap((l) => {
			// Shorts and playlists only show under their own chips.
			// oxlint-disable-next-line typescript/no-unsafe-member-access
			if (l.content_type === 'PLAYLIST') {
				return []
			}

			const lockup = parseLockup(l, opts)

			if (!lockup || (lockup.type === 'short') !== (opts?.type === 'shorts')) {
				return []
			}

			return [fromLockupVideo(lockup)]
		}),
	]

	const playlists: SearchPlaylistResult[] = items.lockups.flatMap((l) => {
		const playlist = l instanceof YTNodes.LockupView ? parseSearchPlaylist(l) : null

		return playlist ? [playlist] : []
	})

	// oxlint-disable-next-line anti-slop/no-known-value-widening
	return { channels, playlists, videos }
}

/**
 * Fetches a page of search results for `query`. Pass `cursor` (from a previous page's
 * `nextCursor`) to load continuation pages. The token is opaque to the client.
 *
 * Throws on YouTube failures; callers should treat thrown errors as 502.
 */
// oxlint-disable-next-line eslint/max-statements
export async function searchPage(
	query: string,
	cursor?: string,
	type?: SearchType | null,
): Promise<SearchPage> {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (cursor) {
		// Continuation page: resume from the opaque cursor token.
		const resp = await guard(
			'innertube-browse',
			// oxlint-disable-next-line typescript/promise-function-async
			() => {
				recordYoutubeRequest()

				return withTimeout(
					(async () =>
						// oxlint-disable-next-line unicorn/no-await-expression-member
						(await youtube()).actions.execute('search', {
							token: cursor,
							request: 'CONTINUATION_REQUEST_TYPE_SEARCH',
							parse: true,
						}))(),
					YOUTUBE_SEARCH_TIMEOUT_MS,
				)
			},
			{ retry: true },
		)

		// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const memo = (resp as any).on_response_received_commands_memo
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		invariant(memo, 'No continuation memo in search response')

		// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const headerMemo = (resp as any).header_memo

		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		const videoNodes = memo.getType(YTNodes.Video)
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		const channelNodes = memo.getType(YTNodes.Channel)
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		const lockupNodes = memo.getType(YTNodes.LockupView)
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		const shortsNodes = memo.getType(YTNodes.ShortsLockupView)

		const { channels, playlists, videos } = parseSearchMemoItems(
			{
				// oxlint-disable-next-line typescript/no-unsafe-assignment
				videos: videoNodes,
				// oxlint-disable-next-line typescript/no-unsafe-assignment
				channels: channelNodes,
				// oxlint-disable-next-line typescript/no-unsafe-assignment
				lockups: [...lockupNodes, ...shortsNodes],
			},
			{ type },
		)

		const nextCursor = extractContinuationToken(memo, headerMemo)

		return { channels, playlists, videos, nextCursor }
	}

	// First page
	const search = await guard(
		'innertube-browse',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(
				(async () => {
					const client = await youtube()

					return client.search(query, searchFilters(type))
				})(),
				YOUTUBE_SEARCH_TIMEOUT_MS,
			)
		},
		{ retry: true },
	)

	// Iterate search.results in order to preserve the display ordering (channel first, then videos).
	const channels: SearchChannelResult[] = []
	const playlists: SearchPlaylistResult[] = []
	const videos: VideoCardData[] = []

	for (const item of search.results) {
		if (item.type === 'Channel') {
			const ch = parseSearchChannel(item)

			if (ch) {
				channels.push(ch)
			}
		} else if (item.type === 'Video') {
			const v = parseVideoRenderer(item)

			if (v) {
				videos.push(v)
			}
		} else if (item instanceof YTNodes.LockupView) {
			const playlist = parseSearchPlaylist(item)

			if (playlist) {
				playlists.push(playlist)

				continue
			}

			const lockup = parseLockup(item)

			if (!lockup || (lockup.type === 'short') !== (type === 'shorts')) {
				continue
			}

			videos.push(fromLockupVideo(lockup))
		} else if (item instanceof YTNodes.GridShelfView && type === 'shorts') {
			for (const child of item.contents) {
				const lockup = parseLockup(child)

				if (lockup) {
					videos.push(fromLockupVideo(lockup))
				}
			}
		}
	}

	const nextCursor = extractContinuationToken(search.memo, search.page.header_memo)

	return { channels, playlists, videos, nextCursor }
}

export { parseSearchChannel, type SearchChannelResult } from './channel'

export { searchItems } from './ordered'

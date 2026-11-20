import { type } from 'arktype'
import { YTNodes, type YT } from 'youtubei.js'

import { linkify } from '#/lib/linkify'
import type { VideoCardData } from '#/lib/video-card'
import { cached } from '#/server/cache'
import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import { decodeDate } from '#/server/invidious/decode-date'
import { userPictureUrl, ytimgThumbnailUrl } from '#/server/proxy-url'

import { PLAYLIST_PAGE_SIZE } from './playlist-entries'
import {
	fetchNextFromYoutube,
	loadYoutubePlaylist,
	playlistItemCard,
	type YoutubePlaylistDeps,
} from './youtube-playlist'

type Playlist = InstanceType<typeof YT.Playlist>

/** YouTube serves playlists in chunks of 100 items; one cache entry per chunk. */
const CHUNK = 100

/** Upstream returns up to two chunks per request, starting up to 50 items before the offset. */
const WINDOW = 200

const LOOKBACK = 50

/**
 * Upper bound on the chunks walked to find a continuation video. Upstream resolves the index with
 * one `next` call; we bound the chunk walk instead, so a bogus id cannot fan out indefinitely.
 */
const MAX_CONTINUATION_CHUNKS = 10

const TTL_MS = 15 * 60 * 1000

export interface PlaylistDocumentVideo extends VideoCardData {
	/** 0-based position in the playlist. */
	index: number
}

export interface YoutubePlaylistDocument {
	id: string
	title: string
	author: string
	authorId: string
	/** Proxied avatar path (`/img/usr/...`), or null. */
	authorImage: string | null
	subtitle: string | null
	description: string
	descriptionHtml: string
	/** Proxied thumbnail path (`/img/<id>/<file>`), or null. */
	thumbnail: string | null
	videoCount: number
	viewCount: number
	/** Unix seconds. */
	updated: number
	videos: PlaylistDocumentVideo[]
}

interface Chunk {
	playlist: Playlist
	videos: PlaylistDocumentVideo[]
}

export interface PlaylistDocumentOptions extends YoutubePlaylistDeps {
	/** 0-based item offset; videos start up to 50 items earlier, as upstream does. */
	offset?: number
	/** A video id: when the offset is 0, the window starts at that video's position. */
	continuation?: string | null
}

function chunkVideos(playlist: Playlist, chunkIndex: number): PlaylistDocumentVideo[] {
	const videos: PlaylistDocumentVideo[] = []

	for (const [position, item] of playlist.items.entries()) {
		const card = playlistItemCard(item)

		if (card) {
			const shown = item.is(YTNodes.PlaylistVideo) ? Number(item.index.toString()) : Number.NaN

			videos.push({
				...card,
				index: Number.isInteger(shown) ? shown - 1 : chunkIndex * CHUNK + position,
			})
		}
	}

	return videos
}

/**
 * Loads chunk `chunkIndex`, reusing the cached previous chunk to continue from, so a cold page N
 * makes N continuation calls and a cached page makes none.
 */
// oxlint-disable-next-line typescript/promise-function-async
function loadChunk(
	id: string,
	chunkIndex: number,
	options: PlaylistDocumentOptions,
): Promise<Chunk> {
	return cached(`ytpl:${id}:${chunkIndex}`, TTL_MS, async () => {
		if (chunkIndex === 0) {
			const playlist = await loadYoutubePlaylist(id, options.fetchPlaylist)

			return { playlist, videos: chunkVideos(playlist, 0) }
		}

		const previous = await loadChunk(id, chunkIndex - 1, options)
		const playlist = await (options.fetchNext ?? fetchNextFromYoutube)(previous.playlist)

		return { playlist, videos: chunkVideos(playlist, chunkIndex) }
	})
}

function count(text: string | undefined): number {
	return Number(/\d[\d,]*/u.exec(text ?? '')?.[0].replaceAll(',', '') ?? 0)
}

function header(id: string, playlist: Playlist): Omit<YoutubePlaylistDocument, 'videos'> {
	const { info } = playlist
	const description = info.description ?? ''
	const updated = decodeDate(info.last_updated.replace(/^(?:Last updated on|Updated) /u, ''))

	return {
		id,
		title: info.title ?? id,
		// oxlint-disable-next-line typescript/no-unnecessary-condition -- author is absent without sidebar or header.
		author: info.author?.name ?? '',
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		authorId: info.author?.id ?? '',
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		authorImage: userPictureUrl(info.author?.thumbnails[0]?.url, 176),
		subtitle: info.subtitle?.toString() ?? null,
		description,
		descriptionHtml: description === '' ? '<p></p>' : linkify(description),
		thumbnail: ytimgThumbnailUrl(info.thumbnails[0]?.url),
		videoCount: count(info.total_items),
		viewCount: count(info.views),
		updated: updated === 0 ? Math.floor(Date.now() / 1000) : updated,
	}
}

/**
 * Walks the chunks from the start until one holds `videoId`; its index, or null when it is absent
 * or lies beyond `MAX_CONTINUATION_CHUNKS`.
 */
async function findIndex(id: string, videoId: string, options: PlaylistDocumentOptions) {
	for (let chunkIndex = 0; chunkIndex < MAX_CONTINUATION_CHUNKS; chunkIndex += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Chunks form a chain: each needs the previous one.
		const chunk = await loadChunk(id, chunkIndex, options)
		const found = chunk.videos.find((video) => video.id === videoId)

		if (found) {
			return found.index
		}

		if (!chunk.playlist.has_continuation) {
			return null
		}
	}

	return null
}

/** The videos with an index in `[start, start + size)`, and whether the playlist goes on after them. */
async function loadWindow(
	id: string,
	{ start, size }: { start: number; size: number },
	options: YoutubePlaylistDeps,
): Promise<{ videos: PlaylistDocumentVideo[]; hasMore: boolean }> {
	const lastChunk = Math.floor((start + size - 1) / CHUNK)
	const videos: PlaylistDocumentVideo[] = []
	let hasMore = false

	for (let chunkIndex = Math.floor(start / CHUNK); chunkIndex <= lastChunk; chunkIndex += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Chunks form a chain: each needs the previous one.
		const chunk = await loadChunk(id, chunkIndex, options)

		videos.push(
			...chunk.videos.filter((video) => video.index >= start && video.index < start + size),
		)

		hasMore =
			chunk.playlist.has_continuation || chunk.videos.some((video) => video.index >= start + size)

		if (!chunk.playlist.has_continuation) {
			break
		}
	}

	return { videos, hasMore }
}

/** True when `offset` is past the end. A non-positive total means YouTube omitted or garbled it, so the chunk walk decides instead. */
function pastEnd(offset: number, document: Pick<YoutubePlaylistDocument, 'videoCount'>): boolean {
	return offset < 0 || (document.videoCount > 0 && offset >= document.videoCount)
}

/**
 * The playlist header plus up to 200 videos from `offset - min(offset, 50)` (upstream
 * `get_playlist_videos`); empty when the offset is past the end. Throws `PlaylistNotFoundError`.
 */
export async function getYoutubePlaylistDocument(
	id: string,
	options: PlaylistDocumentOptions = {},
): Promise<YoutubePlaylistDocument> {
	const first = await loadChunk(id, 0, options)
	const document = header(id, first.playlist)
	let offset = options.offset ?? 0

	if (
		offset === 0 &&
		options.continuation !== undefined &&
		options.continuation !== null &&
		options.continuation !== ''
	) {
		offset = (await findIndex(id, options.continuation, options)) ?? 0
	}

	if (pastEnd(offset, document)) {
		return { ...document, videos: [] }
	}

	const start = offset - Math.min(offset, LOOKBACK)
	const { videos } = await loadWindow(id, { start, size: WINDOW }, options)

	return { ...document, videos }
}

/* The cursor of the native API: the index the next page starts at. The bound is the old `index`'s. */
const offsetSchema = type({ offset: '0 <= number.integer <= 10000000' })

function pageCursor(id: string): CursorKind<typeof offsetSchema> {
	return cursorKind(`playlist-youtube:${id}`, offsetSchema)
}

/**
 * One page of a YouTube playlist for the native API: the header and `PLAYLIST_PAGE_SIZE` videos
 * from where `cursor` points (the start without one), and the cursor of the next page, null on
 * the last. A cursor of another list is 400 `INVALID_CURSOR`. Throws `PlaylistNotFoundError`.
 */
export async function getYoutubePlaylistPage(
	id: string,
	cursor: string | undefined,
	options: YoutubePlaylistDeps = {},
): Promise<YoutubePlaylistDocument & { nextCursor: string | null }> {
	const offset = cursor === undefined ? 0 : decodeCursor(pageCursor(id), cursor).offset
	const first = await loadChunk(id, 0, options)
	const document = header(id, first.playlist)

	if (pastEnd(offset, document)) {
		return { ...document, videos: [], nextCursor: null }
	}

	const { videos, hasMore } = await loadWindow(
		id,
		{ start: offset, size: PLAYLIST_PAGE_SIZE },
		options,
	)

	return {
		...document,
		videos,
		nextCursor: hasMore
			? encodeCursor(pageCursor(id), { offset: offset + PLAYLIST_PAGE_SIZE })
			: null,
	}
}

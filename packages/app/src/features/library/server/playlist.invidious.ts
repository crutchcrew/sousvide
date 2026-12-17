import { HttpError } from '#/server/http'
import type {
	invidiousPlaylistContract,
	playlistVideoContract,
} from '#/server/invidious/contracts/auth-playlist'
import { videoThumbnails } from '#/server/invidious/urls'
import type { PlaylistVideoRow } from '#/server/library'

import type { PlaylistHead, Privacy } from './playlist'

/* The Invidious serializers of a library playlist; `playlist.ts` loads what they take. */

const PRIVACY = { public: 'Public', unlisted: 'Unlisted', private: 'Private' } as const

const PRIVACY_KEYS: readonly Privacy[] = ['public', 'unlisted', 'private']

/*
 * An entry's `indexId` is its own random 63 bits in uppercase hex (`playlist_videos.indexId`), as
 * upstream's is a random non-negative int64. Hex is case-free, so a lowercase copy names the same
 * entry.
 */
const INDEX_ID = /^[0-9A-F]{16}$/iu

/** The stored form of an `indexId`; null for anything that cannot be one. */
export function parseIndexId(value: string | undefined): string | null {
	return value !== undefined && INDEX_ID.test(value) ? value.toUpperCase() : null
}

export function parsePrivacy(value: string | undefined): Privacy | null {
	return PRIVACY_KEYS.find((key) => key === value?.toLowerCase()) ?? null
}

/* Upstream strips angle brackets and keeps 150 bytes; 150 characters is the closest safe cut. */
export function cleanTitle(value: string): string {
	return value.replaceAll(/[<>]/gu, '').slice(0, 150)
}

function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;')
}

export function playlistEntry(
	entry: PlaylistVideoRow,
	index: number,
	origin: string,
): typeof playlistVideoContract.infer {
	const authorId = entry.channelId ?? ''

	return {
		type: 'video',
		title: entry.title ?? '',
		videoId: entry.videoId,
		author: entry.channelTitle ?? '',
		authorId,
		authorUrl: `/channel/${authorId}`,
		videoThumbnails: videoThumbnails(origin, entry.videoId),
		index,
		indexId: entry.indexId,
		lengthSeconds: entry.duration ?? 0,
		liveNow: (entry.type === 'livestream' || entry.type === 'station') && entry.startedAt !== null,
	}
}

/** `offset` is the playlist index of the first entry: upstream numbers the entries of a page from it. */
export function invidiousPlaylist(
	head: PlaylistHead,
	{ entries, offset }: { entries: PlaylistVideoRow[]; offset: number },
	origin: string,
): typeof invidiousPlaylistContract.infer {
	return {
		type: 'invidiousPlaylist',
		title: head.title,
		playlistId: head.id,
		author: head.author,
		authorId: null,
		authorUrl: null,
		authorThumbnails: [],
		description: head.description,
		descriptionHtml: escapeHtml(head.description),
		videoCount: head.videoCount,
		viewCount: 0,
		updated: Math.floor(head.updatedAt.getTime() / 1000),
		isListed: head.privacy === 'public',
		privacy: PRIVACY[head.privacy],
		videos: entries.map((entry, index) => playlistEntry(entry, offset + index, origin)),
	}
}

/**
 * Upstream has no unique titles; ours answer 409 from the command, which an Invidious client
 * reads as a 400 like every other refused input. Rethrows anything else.
 */
export function invidiousTitleError(cause: unknown): never {
	if (cause instanceof HttpError && cause.code === 'PLAYLIST_TITLE_TAKEN') {
		throw new HttpError(400, 'BAD_REQUEST', cause.message)
	}

	throw cause
}

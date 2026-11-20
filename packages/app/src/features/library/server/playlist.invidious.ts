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
 * Upstream renders the index as the uppercase hex of a random int64; ours is the entry's rank,
 * which is unique within a playlist and survives restarts. It is hex-encoded so it stays URL-safe
 * whatever characters a key holds.
 */
export function indexId(rank: string): string {
	return new TextEncoder().encode(rank).toHex().toUpperCase()
}

/** The rank an `indexId` names; null for anything that is not the hex of a key. */
export function parseIndexId(value: string | undefined): string | null {
	if (value === undefined || !/^(?:[0-9A-F]{2})+$/iu.test(value)) {
		return null
	}

	return new TextDecoder().decode(Uint8Array.fromHex(value))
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
		indexId: indexId(entry.rank),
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
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A catch handler takes whatever was thrown.
export function invidiousTitleError(error: unknown): never {
	if (error instanceof HttpError && error.code === 'PLAYLIST_TITLE_TAKEN') {
		throw new HttpError(400, 'BAD_REQUEST', error.message)
	}

	throw error
}

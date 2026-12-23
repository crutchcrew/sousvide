import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import { HttpError } from '#/server/http'
import { withWatchProgress, type PlaylistVideoRow } from '#/server/library'
import type { User } from '#/server/user'

import { resolvePlaylist } from './library'
import { isSystemPlaylistAlias, type PlaylistHead, type Privacy } from './playlist'
import { listPlaylistEntries, type PlaylistEntries } from './playlist-entries'
import {
	getYoutubePlaylist,
	PlaylistNotFoundError,
	type YoutubePlaylistResult,
} from './youtube-playlist'

/** What `/playlist?list=…` renders. `status` and `signin` are answered without a page. */
export type PlaylistPage =
	| { kind: 'status'; status: 400 | 404 | 502 }
	| { kind: 'signin' }
	| { kind: 'radio' }
	| ({ kind: 'youtube' } & YoutubePlaylistResult)
	| {
			kind: 'local'
			id: string
			title: string
			/** Only the owner sees the description. */
			description: string
			privacy: Privacy
			videoCount: number
			updatedAt: Date | null
			videos: PlaylistVideoRow[]
			/** The `?…` of the next page, null on the last one. */
			olderSearch: string | null
			/** The owner of a user-created playlist may edit, reorder and delete it. */
			canEdit: boolean
	  }

export type LocalPlaylistPage = Extract<PlaylistPage, { kind: 'local' }>

/** Watch later and liked: their rows are removed, but the list is never edited, reordered or deleted. */
export function isSystemPage({ id }: LocalPlaylistPage): boolean {
	return ['LL', 'WL'].some((prefix) => id.startsWith(prefix))
}

const YOUTUBE_PREFIXES = ['PL', 'UU', 'OL', 'FL']

interface Deps {
	db?: Db
	/** Videos of a local playlist to load (default 50, at most 100). */
	limit?: number
	fetchPlaylist?: NonNullable<Parameters<typeof getYoutubePlaylist>[1]>['fetchPlaylist']
}

/**
 * Loads everything the playlist page renders: a YouTube playlist (PL…, UU…, OL…, FL…), the radio
 * placeholder (RD…), or a local playlist (system or user-created) with one page of videos.
 * `cursorParam` only applies to local playlists; an invalid one is a 400.
 */
// oxlint-disable-next-line eslint/max-params
export async function loadPlaylistPage(
	user: User | null,
	list: string,
	cursorParam: string | null,
	{ db = defaultDb, fetchPlaylist, limit = 50 }: Deps = {},
): Promise<PlaylistPage> {
	// Radio/mix playlists are not supported yet; render a page, not a bare 404.
	if (list.startsWith('RD')) {
		return { kind: 'radio' }
	}

	if (YOUTUBE_PREFIXES.some((p) => list.startsWith(p))) {
		let result: YoutubePlaylistResult

		try {
			result = await getYoutubePlaylist(list, { fetchPlaylist })
		} catch (error) {
			return { kind: 'status', status: error instanceof PlaylistNotFoundError ? 404 : 502 }
		}

		return { kind: 'youtube', ...result, videos: await withWatchProgress(user, result.videos, db) }
	}

	// A signed-out viewer of `WL`, `LL` or `HL` is sent to sign in; every other refusal is a 404.
	if (isSystemPlaylistAlias(list) && !user) {
		return { kind: 'signin' }
	}

	let head: PlaylistHead

	try {
		head = resolvePlaylist(user, list, { write: false, db })
	} catch (error) {
		if (error instanceof HttpError) {
			return { kind: 'status', status: 404 }
		}

		throw error
	}

	const owned = user !== null && user.id === head.userId

	let page: PlaylistEntries

	try {
		page = listPlaylistEntries(
			head.id,
			{ cursor: cursorParam ?? undefined, limit, viewer: user },
			db,
		)
	} catch (error) {
		if (error instanceof HttpError) {
			return { kind: 'status', status: 400 }
		}

		throw error
	}

	const { entries, nextCursor } = page

	return {
		kind: 'local',
		id: head.id,
		title: head.title,
		description: owned ? head.description : '',
		privacy: head.privacy,
		videoCount: head.videoCount,
		updatedAt: head.updatedAt,
		videos: entries,
		olderSearch:
			nextCursor === null
				? null
				: `?list=${encodeURIComponent(list)}&cursor=${encodeURIComponent(nextCursor)}`,
		canEdit: owned && head.kind === null,
	}
}

import { hasYoutubeListPrefix } from '#/lib/queue'
import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import { withDeArrowRowTitles, withDeArrowTitles } from '#/server/dearrow-titles'
import { HttpError } from '#/server/http'
import { withWatchProgress, type PlaylistVideoRow } from '#/server/library'
import type { User } from '#/server/user'

import { resolvePlaylist } from './library'
import { isSystemPlaylistAlias, playlistViewer, type PlaylistHead, type Privacy } from './playlist'
import { listPlaylistEntries, type PlaylistEntries } from './playlist-entries'
import {
	getYoutubePlaylist,
	PlaylistNotFoundError,
	type YoutubePlaylistPageDeps,
	type YoutubePlaylistResult,
} from './youtube-playlist'

/** What `/playlist?list=…` renders. `status` and `signin` are answered without a page. */
export type PlaylistPage =
	| { kind: 'status'; status: 400 | 404 | 502 }
	| { kind: 'signin' }
	| { kind: 'radio' }
	| ({
			kind: 'youtube'
			/** The `?…` of the next page, null on the last one. */
			olderSearch: string | null
	  } & Omit<YoutubePlaylistResult, 'nextCursor'>)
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

export type YoutubePlaylistPage = Extract<PlaylistPage, { kind: 'youtube' }>

export type LocalPlaylistPage = Extract<PlaylistPage, { kind: 'local' }>

/** Watch later and liked: their rows are removed, but the list is never edited, reordered or deleted. */
export function isSystemPage({ id }: LocalPlaylistPage): boolean {
	return ['LL', 'WL'].some((prefix) => id.startsWith(prefix))
}

interface Deps extends YoutubePlaylistPageDeps {
	db?: Db
	/** Videos of a local playlist to load (default 50, at most 100). */
	limit?: number
}

function searchOf(list: string, nextCursor: string | null): string | null {
	return nextCursor === null
		? null
		: `?list=${encodeURIComponent(list)}&cursor=${encodeURIComponent(nextCursor)}`
}

async function loadYoutubePage(
	user: User | null,
	list: string,
	{ cursor, db, ...deps }: YoutubePlaylistPageDeps & { cursor: string | undefined; db: Db },
): Promise<PlaylistPage> {
	try {
		const { nextCursor, ...result } = await getYoutubePlaylist(list, { cursor, ...deps })

		return {
			kind: 'youtube',
			...result,
			videos: await withWatchProgress(user, result.videos, db),
			olderSearch: searchOf(list, nextCursor),
		}
	} catch (error) {
		if (error instanceof HttpError) {
			return { kind: 'status', status: 400 }
		}

		return { kind: 'status', status: error instanceof PlaylistNotFoundError ? 404 : 502 }
	}
}

/**
 * Loads everything the playlist page renders: a YouTube playlist (PL…, UU…, OL…, FL…), the radio
 * placeholder (RD…), or a local playlist (system or user-created) with one page of videos.
 * `cursorParam` is the cursor of a later page; an invalid one is a 400.
 */
// oxlint-disable-next-line eslint/max-params
export async function loadPlaylistPage(
	user: User | null,
	list: string,
	cursorParam: string | null,
	{ db = defaultDb, limit = 50, ...youtubeDeps }: Deps = {},
): Promise<PlaylistPage> {
	// Radio/mix playlists are not supported yet; render a page, not a bare 404.
	if (list.startsWith('RD')) {
		return { kind: 'radio' }
	}

	if (hasYoutubeListPrefix(list)) {
		return loadYoutubePage(user, list, { cursor: cursorParam ?? undefined, db, ...youtubeDeps })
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

	const viewer = playlistViewer(head, user?.id ?? null)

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
		description: viewer?.owned === true ? head.description : '',
		privacy: head.privacy,
		videoCount: head.videoCount,
		updatedAt: head.updatedAt,
		videos: entries,
		olderSearch: searchOf(list, nextCursor),
		canEdit: viewer?.canEdit === true,
	}
}

/**
 * The page with DeArrow's titles on its videos, for what renders them as a list. Not part of
 * `loadPlaylistPage`: the watch page's queue reads that too, and shouldn't wait for up to 100 lookups.
 */
export async function withPageTitles(user: User | null, page: PlaylistPage): Promise<PlaylistPage> {
	if (page.kind === 'local') {
		return { ...page, videos: await withDeArrowRowTitles(user, page.videos) }
	}

	return page.kind === 'youtube'
		? { ...page, videos: await withDeArrowTitles(user, page.videos) }
		: page
}

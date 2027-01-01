import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylistPrefix,
	type PLAYLIST_PRIVACY,
	type PlaylistKind,
} from '#/server/db/schema/library'
import { usersTable } from '#/server/db/schema/users'
import { videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import type { User } from '#/server/user'

/*
 * The canonical playlist loader: the native API, the Invidious API and the pages all read a
 * library playlist through these, and each serializes the head in its own file.
 */

export type Privacy = (typeof PLAYLIST_PRIVACY)[number]

export interface PlaylistHead {
	id: string
	userId: string
	kind: PlaylistKind | null
	title: string
	description: string
	privacy: Privacy
	videoCount: number
	updatedAt: Date
	author: string
}

/** A head plus the cover of its card and what the card's Play starts with. */
export interface PlaylistRow extends PlaylistHead {
	firstVideoId: string | null
	/** The top video that can be watched; null when there is none. */
	playVideoId: string | null
}

const SYSTEM_ALIASES = new Set(['WL', 'LL', 'HL'])

/** True for exactly `WL`, `LL` or `HL`: the alias of the viewer's own system playlist (`alias + user.id`). */
export function isSystemPlaylistAlias(id: string): boolean {
	return SYSTEM_ALIASES.has(id)
}

/**
 * The id a native document names a playlist by: `WL`, `LL` or `HL` for the viewer's own system
 * playlists, so a document never carries their user id; the full id for every other playlist.
 */
export function playlistAlias(
	head: Pick<PlaylistHead, 'id' | 'userId' | 'kind'>,
	viewerId: string | null,
): string {
	return head.kind !== null && head.userId === viewerId ? systemPlaylistPrefix(head.kind) : head.id
}

/** What the viewer may do with a playlist they can see. It never says who else owns it. */
export interface PlaylistViewer {
	/** It is the viewer's own: they may add and remove its videos. */
	owned: boolean
	/** They may change its title, description and privacy, and delete it. */
	canEdit: boolean
	/** They may move its videos. */
	canReorder: boolean
}

/**
 * The viewer's rights on a playlist, as the library commands enforce them; null for an anonymous
 * viewer. A YouTube playlist has no head here and belongs to nobody on this server.
 */
export function playlistViewer(
	head: Pick<PlaylistHead, 'userId' | 'kind'> | null,
	viewerId: string | null,
): PlaylistViewer | null {
	if (viewerId === null) {
		return null
	}

	const owned = head?.userId === viewerId

	return {
		owned,
		canEdit: owned && head.kind === null,
		canReorder: owned && head.kind !== 'history',
	}
}

const headColumns = {
	id: playlistsTable.id,
	userId: playlistsTable.userId,
	kind: playlistsTable.kind,
	title: playlistsTable.title,
	description: playlistsTable.description,
	privacy: playlistsTable.privacy,
	videoCount: playlistsTable.videoCount,
	updatedAt: playlistsTable.updatedAt,
	author: sql<string>`coalesce(${usersTable.displayName}, ${usersTable.username})`,
}

export function readPlaylistHead(id: string, db: Db = defaultDb): PlaylistHead | null {
	return (
		db
			.select(headColumns)
			.from(playlistsTable)
			.innerJoin(usersTable, eq(usersTable.id, playlistsTable.userId))
			.where(eq(playlistsTable.id, id))
			.get() ?? null
	)
}

/** The top video of each playlist, the cover of its card: a correlated subquery per row. */
function firstVideoSubquery(db: Db) {
	return db
		.select({ id: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistsTable.id))
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.limit(1)
}

/** The top video of each playlist that a queue may hold: `isQueueable`, in SQL. */
function playVideoSubquery(db: Db) {
	const { scheduledAt } = videosTable
	const started = or(isNull(scheduledAt), lte(scheduledAt, new Date()))

	return db
		.select({ id: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.innerJoin(videosTable, eq(videosTable.id, playlistVideosTable.videoId))
		.where(
			and(
				eq(playlistVideosTable.playlistId, playlistsTable.id),
				eq(videosTable.membersOnly, false),
				eq(videosTable.unavailable, false),
				started,
			),
		)
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.limit(1)
}

/**
 * The user's playlists, oldest first, so the system ones lead. History is left out unless asked
 * for: the playlists page and the Invidious list don't show it. One query, no N+1.
 */
export function listPlaylists(
	user: User,
	{ history = false }: { history?: boolean } = {},
	db: Db = defaultDb,
): PlaylistRow[] {
	return db
		.select({
			...headColumns,
			firstVideoId: sql<string | null>`(${firstVideoSubquery(db)})`,
			playVideoId: sql<string | null>`(${playVideoSubquery(db)})`,
		})
		.from(playlistsTable)
		.innerJoin(usersTable, eq(usersTable.id, playlistsTable.userId))
		.where(
			and(
				eq(playlistsTable.userId, user.id),
				history ? undefined : sql`${playlistsTable.kind} IS NOT 'history'`,
			),
		)
		.orderBy(playlistsTable.createdAt)
		.all()
}

/** Whether the user already has a playlist with this title, other than `exceptId`. */
export function titleTaken(
	userId: string,
	title: string,
	{ exceptId = null, db = defaultDb }: { exceptId?: string | null; db?: Db } = {},
): boolean {
	const row = db
		.select({ id: playlistsTable.id })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, title)))
		.get()

	return row !== undefined && row.id !== exceptId
}

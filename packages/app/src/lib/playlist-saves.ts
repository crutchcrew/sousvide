import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import { announcePlaylistChange } from './list-changes'
import { exactText, type PluralMessage } from './plural'

/*
 * The requests behind saving a video to playlists, for the Save video dialog and the watch page's
 * Save button (`components/save-to-playlist.svelte`).
 */

const listedPlaylist = v.object({
	id: v.string(),
	title: v.string(),
	kind: v.nullable(v.string()),
	contains: v.boolean(),
})

const playlistsDocument = v.object({ playlists: v.array(listedPlaylist) })

const createdPlaylist = v.object({ id: v.string(), title: v.string() })

const playlistError = v.object({ error: v.object({ message: v.string() }) })

/** A playlist a video can be saved to: its checkbox (`checked`), and whether the server holds the video (`contains`). */
export interface PlaylistItem {
	id: string
	title: string
	kind: string | null
	checked: boolean
	contains: boolean
}

/** One thing a save sends: the video goes into the playlist (`add`) or comes out of it. */
export interface SaveChange {
	id: string
	title: string
	kind: string | null
	add: boolean
}

/** What a save says about several playlists; `thenRemoved` follows on from `{saved}`, the text before it. */
export type SaveMessages = Record<'added' | 'removed' | 'thenRemoved' | 'failed', PluralMessage>

/* `fetch`, as a parameter so a spec can stand in for it. */
type Send = (url: string, init?: RequestInit) => Promise<Response>

/** The playlists a video can be saved to, checked where they hold it. Throws when the request fails. */
export async function listPlaylists(videoId: string, send: Send = fetch): Promise<PlaylistItem[]> {
	const response = await send(`/api/playlists?contains=${encodeURIComponent(videoId)}`)

	invariant(response.ok, () => `${response.status}`)

	const { playlists } = v.parse(playlistsDocument, await response.json())

	// History is a playlist too, but a watch is not something to save a video to.
	return playlists.flatMap((playlist) =>
		playlist.kind === 'history' ? [] : [{ ...playlist, checked: playlist.contains }],
	)
}

/**
 * Creates a playlist. Resolves with it, or with the message to show when the server refuses the
 * title; throws when the request never arrives.
 */
export async function createPlaylist(
	title: string,
	send: Send = fetch,
): Promise<Pick<PlaylistItem, 'id' | 'title' | 'kind'> | { error: string }> {
	const response = await send('/api/playlists', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ title }),
	})

	if (response.ok) {
		return { ...v.parse(createdPlaylist, await response.json()), kind: null }
	}

	const failure = v.safeParse(playlistError, await response.json().catch(() => null))

	return {
		error: failure.success ? failure.output.error.message : 'Could not create the playlist',
	}
}

/** Sends every change at once and says which were applied and which failed. */
export async function applyChanges(
	videoId: string,
	changes: SaveChange[],
	send: Send = fetch,
): Promise<{ applied: SaveChange[]; failed: SaveChange[] }> {
	const results = await Promise.all(
		changes.map(async (change) => {
			try {
				const response = await send(`/api/playlists/${change.id}/videos/${videoId}`, {
					method: change.add ? 'PUT' : 'DELETE',
				})

				return response.ok
			} catch {
				return false
			}
		}),
	)

	const applied = changes.filter((_, index) => results[index])

	for (const change of applied) {
		announcePlaylistChange(change.id)
	}

	return {
		applied,
		failed: changes.filter((_, index) => !results[index]),
	}
}

/* Watch later and Liked videos go by their names; a playlist of the user's own is quoted. */
function named({ kind, title }: SaveChange): string {
	return kind === null ? `“${title}”` : title
}

function failedOne(change: SaveChange): string {
	return `Couldn't ${change.add ? 'save to' : 'remove from'} ${named(change)}. Try again.`
}

function savedOne(change: SaveChange): string {
	return `${change.add ? 'Saved to' : 'Removed from'} ${named(change)}`
}

/** The error to show for the changes a save could not apply. */
export function failedMessage(failed: SaveChange[], messages: SaveMessages): string {
	return failed.length === 1 ? failedOne(failed[0]) : exactText(messages.failed, failed.length)
}

/**
 * The confirmation for the changes a save applied: "Saved to “Road trip”", "Saved to 2 playlists";
 * null for none. A playlist changed twice counts once, as it ended up.
 */
export function savedMessage(applied: SaveChange[], messages: SaveMessages): string | null {
	const last = [...new Map(applied.map((change) => [change.id, change])).values()]
	const added = last.filter((change) => change.add)
	const removed = last.filter((change) => !change.add)

	if (added.length === 0 && removed.length === 0) {
		return null
	}

	if (added.length === 0) {
		return removed.length === 1 ? savedOne(removed[0]) : exactText(messages.removed, removed.length)
	}

	const saved = added.length === 1 ? savedOne(added[0]) : exactText(messages.added, added.length)

	if (removed.length === 0) {
		return saved
	}

	return removed.length === 1
		? `${saved}, removed from ${named(removed[0])}`
		: exactText(messages.thenRemoved, removed.length).replace('{saved}', () => saved)
}

/**
 * Adds the video to one playlist or takes it out, for a control that saves at once. Resolves with
 * whether that worked and the toast that says so.
 */
export async function saveAtOnce(
	videoId: string,
	{ playlist, add }: { playlist: Pick<PlaylistItem, 'id' | 'title' | 'kind'>; add: boolean },
	send: Send = fetch,
): Promise<{ ok: boolean; message: string }> {
	const change = { id: playlist.id, title: playlist.title, kind: playlist.kind, add }
	const { failed } = await applyChanges(videoId, [change], send)
	const ok = failed.length === 0

	return { ok, message: ok ? savedOne(change) : failedOne(change) }
}

/**
 * Saves the video to a playlist that "New playlist…" on the watch page just created. Resolves
 * with the playlist as the menu lists it and the toast. When the save fails the playlist exists
 * all the same: it is listed unchecked, and the toast says the video was not saved to it.
 */
export async function saveToNewPlaylist(
	videoId: string,
	created: Pick<PlaylistItem, 'id' | 'title' | 'kind'>,
	send: Send = fetch,
): Promise<{ playlist: PlaylistItem; message: string }> {
	const { ok, message } = await saveAtOnce(videoId, { playlist: created, add: true }, send)

	return { playlist: { ...created, checked: ok, contains: ok }, message }
}

const WATCH_LATER = { id: 'WL', title: 'Watch later', kind: 'watch_later' }

/**
 * Saves a video to Watch later, for the card menu, in one request. The server answers 201 for a
 * video this request added and 200 for one that was there: `already`, for which the caller offers
 * no Undo, since that would remove a save the user made earlier or on another device.
 */
export async function saveToWatchLater(
	videoId: string,
	send: Send = fetch,
): Promise<'saved' | 'already' | 'failed'> {
	try {
		const response = await send(`/api/playlists/${WATCH_LATER.id}/videos/${videoId}`, {
			method: 'PUT',
		})

		if (!response.ok) {
			return 'failed'
		}

		if (response.status !== 201) {
			return 'already'
		}

		announcePlaylistChange(WATCH_LATER.id)

		return 'saved'
	} catch {
		return 'failed'
	}
}

/** Takes a video out of Watch later again: the Undo of `saveToWatchLater`. False when the request failed. */
export async function removeFromWatchLater(videoId: string, send: Send = fetch): Promise<boolean> {
	const { failed } = await applyChanges(videoId, [{ ...WATCH_LATER, add: false }], send)

	return failed.length === 0
}

/**
 * The Save video dialog's Save: sends every checkbox that differs from what the server holds, at
 * once. What was applied becomes what the server holds, so saving again sends only what failed.
 */
export async function saveMarks(
	videoId: string,
	playlists: PlaylistItem[],
	send: Send = fetch,
): Promise<{ playlists: PlaylistItem[]; applied: SaveChange[]; failed: SaveChange[] }> {
	const changes = playlists.flatMap(({ id, title, kind, checked, contains }) =>
		checked === contains ? [] : [{ id, title, kind, add: checked }],
	)

	const { applied, failed } = await applyChanges(videoId, changes, send)
	const done = new Set(applied.map((change) => change.id))

	return {
		playlists: playlists.map((playlist) =>
			done.has(playlist.id) ? { ...playlist, contains: playlist.checked } : playlist,
		),
		applied,
		failed,
	}
}

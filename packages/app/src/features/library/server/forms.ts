import { type } from 'arktype'

import { safeNextPath } from '#/server/auth/next-path'
import { PLAYLIST_PRIVACY } from '#/server/db/schema/library'
import { HttpError, parseForm } from '#/server/http'
import type { User } from '#/server/user'
import { enumType } from '#/server/validation'

import { clearPlaylist, createPlaylist, deletePlaylist, updatePlaylist } from './library'
import type { Privacy } from './playlist'

/*
 * The page POSTs of the library. A form posts to its own page with a
 * hidden `intent`; the page calls one of these, answers 303 on success and renders itself again
 * with the error otherwise. They run the same commands as `/api/playlists`, so a form and the API
 * can't disagree. The cross-site check stays in the middleware, as for every POST.
 */

const MAX_FORM_BYTES = 8 * 1024

export type FormResult =
	| { ok: true; redirect: string }
	| {
			ok: false
			/** The status the page answers with. */
			status: number
			/** What went wrong, to show on the page. */
			message: string
			/** What the visitor typed into the edit form, to show again; empty when the body was never read. */
			values: { title?: string; description?: string; privacy?: Privacy }
	  }

const playlistForm = type({
	intent: enumType(['edit', 'delete', 'copy']),
	'title?': 'string',
	'description?': 'string',
	'privacy?': enumType(PLAYLIST_PRIVACY),
	/* Where a form on another page, such as a card menu, wants to return to. */
	'next?': 'string',
}).onUndeclaredKey('delete')

const historyForm = type({ intent: enumType(['clear']) }).onUndeclaredKey('delete')

type Failure = Extract<FormResult, { ok: false }>

/** The page's answer to what a command or the form parser refused with. */
function refused(error: HttpError, values: Failure['values'] = {}): Failure {
	return { ok: false, status: error.status, message: error.message, values }
}

/** Runs the command a playlist form asks for; the address to go to afterwards. */
async function runPlaylistForm(
	user: User,
	list: string,
	form: typeof playlistForm.infer,
): Promise<string> {
	if (form.intent === 'edit') {
		const { title, description, privacy } = form

		updatePlaylist(user, { playlistId: list, title, description, privacy })

		return `/playlist?list=${encodeURIComponent(list)}`
	}

	if (form.intent === 'delete') {
		deletePlaylist(user, list)

		return safeNextPath(form.next)
	}

	const copy = await createPlaylist(user, { source: list })

	return `/playlist?list=${encodeURIComponent(copy.id)}`
}

/**
 * The form post of `/playlist?list=`: `edit` changes the title, description and privacy, `delete`
 * deletes the playlist and `copy` saves the YouTube playlist the page shows as a new playlist of
 * the user's and opens it.
 */
export async function submitPlaylistForm(
	user: User,
	list: string,
	request: Request,
): Promise<FormResult> {
	let form: typeof playlistForm.infer

	try {
		form = await parseForm(request, playlistForm, { maxBytes: MAX_FORM_BYTES })
	} catch (error) {
		if (error instanceof HttpError) {
			return refused(error)
		}

		throw error
	}

	try {
		return { ok: true, redirect: await runPlaylistForm(user, list, form) }
	} catch (error) {
		if (error instanceof HttpError) {
			const { title, description, privacy } = form

			return refused(error, { title, description, privacy })
		}

		throw error
	}
}

/** The form post of `/feed/history`: `clear` empties the watch history. */
export async function submitHistoryForm(user: User, request: Request): Promise<FormResult> {
	try {
		await parseForm(request, historyForm, { maxBytes: MAX_FORM_BYTES })
		clearPlaylist(user, 'HL')

		return { ok: true, redirect: '/feed/history' }
	} catch (error) {
		if (error instanceof HttpError) {
			return refused(error)
		}

		throw error
	}
}

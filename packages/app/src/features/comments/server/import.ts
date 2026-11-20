import { invariant } from '@crutchcrew/invariant'

import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import { HttpError } from '#/server/http'
import { CircuitOpenError } from '#/server/upstream'

import {
	COMMENTS_OFF_MESSAGE,
	getComments,
	isCommentsDisabledError,
	type CommentsDocument,
} from './comments'
import { readRepliesToken, type ListKey } from './store'
import { appendToList, replaceList, storeDisabled } from './store-write'

/** Thrown by a read when YouTube turned comments off; the routes answer it as they always did. */
export class CommentsDisabledError extends Error {
	public name = 'CommentsDisabledError'

	public constructor() {
		super(COMMENTS_OFF_MESSAGE)
	}
}

/* Concurrent callers for one key share a single run. */
async function shared<T>(
	runs: Map<string, Promise<T>>,
	key: string,
	run: () => Promise<T>,
): Promise<T> {
	const running = runs.get(key)

	if (running !== undefined) {
		const result = await running

		return result
	}

	const promise = run().finally(() => {
		runs.delete(key)
	})

	runs.set(key, promise)

	const result = await promise

	return result
}

const imports = new Map<string, Promise<void>>()

const appends = new Map<string, Promise<boolean>>()

function flightKey(key: ListKey, step: string): string {
	return `${key.videoId}:${key.list}:${step}`
}

function isSortList(key: ListKey): key is { videoId: string; list: 'top' | 'new' } {
	return key.list === 'top' || key.list === 'new'
}

/** The first page of a list straight from YouTube: a sort's page one, or a comment's first replies. */
async function fetchFirstPage(key: ListKey, database: Db): Promise<CommentsDocument> {
	if (isSortList(key)) {
		const first = await getComments(key.videoId, { continuation: null, sortBy: key.list })

		return first
	}

	const token = readRepliesToken(key.videoId, key.list, database)

	if (token === null) {
		throw new HttpError(404, 'NOT_FOUND', 'Comments not found.')
	}

	const replies = await getComments(key.videoId, { continuation: token, sortBy: 'top' })

	return replies
}

/**
 * Imports a list's first page, replacing what is stored. A video with comments off is stored as
 * such; the next read then throws `CommentsDisabledError` without asking YouTube again.
 */
export async function importList(key: ListKey, database: Db = defaultDb): Promise<void> {
	await shared(imports, flightKey(key, 'import'), async () => {
		try {
			const document = await fetchFirstPage(key, database)

			replaceList(key, { ...document, now: new Date() }, database)
		} catch (error) {
			if (error instanceof Error && isCommentsDisabledError(error) && isSortList(key)) {
				storeDisabled(key, new Date(), database)

				return
			}

			throw error
		}
	})
}

/** Fetches the page after the stored ones and appends it; false when the list moved on meanwhile. */
export async function appendNextPage(
	key: ListKey,
	continuation: string,
	database: Db = defaultDb,
): Promise<boolean> {
	const stored = await shared(appends, flightKey(key, `append:${continuation}`), async () => {
		const document = await getComments(key.videoId, { continuation, sortBy: 'top' })

		return appendToList(key, { ...document, after: continuation, now: new Date() }, database)
	})

	return stored
}

/** How long a failed refresh waits before the next read tries again, so a bad upstream isn't hammered. */
const REFRESH_BACKOFF_MS = 5 * 60_000

const refreshBlockedUntil = new Map<string, number>()

const refreshing = new Set<string>()

async function refresh(key: ListKey, database: Db): Promise<void> {
	const flight = flightKey(key, 'refresh')
	refreshing.add(flight)

	try {
		await importList(key, database)
	} catch (error) {
		refreshBlockedUntil.set(flight, Date.now() + REFRESH_BACKOFF_MS)

		if (!(error instanceof CircuitOpenError)) {
			invariant.error(`[comments] refresh of ${key.videoId}/${key.list} failed:`, error)
		}
	} finally {
		refreshing.delete(flight)
	}
}

/** Re-imports a stale list in the background; the read that noticed it serves what is stored. */
export function refreshInBackground(key: ListKey, database: Db = defaultDb): void {
	const flight = flightKey(key, 'refresh')

	if (refreshing.has(flight) || (refreshBlockedUntil.get(flight) ?? 0) > Date.now()) {
		return
	}

	// oxlint-disable-next-line eslint/no-void -- Fire and forget: refresh logs its own failures and never rejects.
	void refresh(key, database)
}

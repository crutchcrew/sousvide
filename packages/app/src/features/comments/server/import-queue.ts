import { invariant } from '@crutchcrew/invariant'

import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'
import { CircuitOpenError, circuitStates } from '#/server/upstream'
import type { FetchedVideo } from '#/server/video-fetched'

import { importList } from './import'
import { LIST_TTL_MS } from './read'
import { readList } from './store'

/** Imports running at once: comments are a convenience, so they take a small share of the upstream. */
const MAX_IN_FLIGHT = 2

/** Videos waiting for a slot beyond this are dropped; their comments import on first read instead. */
const MAX_WAITING = 50

/* Ids waiting or running, so a video fetched twice in a row is imported once. */
const queued = new Set<string>()

const waiting: string[] = []

let running = 0

async function run(videoId: string, database: Db): Promise<void> {
	try {
		await importList({ videoId, list: 'top' }, database)
	} catch (error) {
		if (!(error instanceof CircuitOpenError)) {
			invariant.error(`[comments] background import of ${videoId} failed:`, error)
		}
	} finally {
		queued.delete(videoId)
		running -= 1
		next(database)
	}
}

function next(database: Db): void {
	while (running < MAX_IN_FLIGHT) {
		const videoId = waiting.shift()

		if (videoId === undefined) {
			return
		}

		running += 1
		// oxlint-disable-next-line eslint/no-void -- Fire and forget: run logs its own failures and never rejects.
		void run(videoId, database)
	}
}

/**
 * Queues an import of a video's top comments: fire and forget, deduped, at most two at a time. It
 * is skipped while the comments upstream is down and for a list that is already stored and fresh.
 */
export function queueTopImport(videoId: string, database: Db = defaultDb): void {
	if (queued.has(videoId) || waiting.length >= MAX_WAITING) {
		return
	}

	if (circuitStates()['innertube-browse'] === 'open') {
		return
	}

	const stored = readList({ videoId, list: 'top' }, database)

	if (stored !== null && Date.now() - stored.fetchedAt.getTime() <= LIST_TTL_MS) {
		return
	}

	queued.add(videoId)
	waiting.push(videoId)
	next(database)
}

/* A broadcast in progress is skipped: its comments are live chat territory and change by the second. */
export function queueFetchedVideo(video: FetchedVideo, database: Db = defaultDb): void {
	if (!video.isLive) {
		queueTopImport(video.id, database)
	}
}

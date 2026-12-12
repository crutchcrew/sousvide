import { invariant } from '@crutchcrew/invariant'
import { and, eq } from 'drizzle-orm'

import type { ImportProgress } from '#/lib/imports'

import { db } from './db'
import { importWarmupsTable } from './db/schema/imports'

type OnProgress = (progress: ImportProgress) => void

/** `signal` aborts when the user cancels the import; `warm` should stop fetching and return. */
type Warm = (onProgress: OnProgress, signal: AbortSignal) => Promise<void>

const STARTING: ImportProgress = { phase: 'channels', done: 0, total: 0 }

/**
 * Latest progress per running warm-up. Only the progress lives here: whether a warm-up is running
 * is its `import_warmups` row, which survives a restart (and a dev-server module reload).
 */
const progressByUser = new Map<string, ImportProgress>()

const controllers = new Map<string, AbortController>()

/** How long a cancel with nothing running yet waits for the warm-up it was meant for. */
const PENDING_CANCEL_MS = 10_000

/** Cancels that arrived before their warm-up registered (the import was still saving), by expiry. */
const pendingCancels = new Map<string, number>()

/**
 * Stops the user's warm-up after the channels already in flight. When none is running yet (the
 * request that started the import is still saving), the next one to start within a few seconds
 * starts cancelled. True when a running warm-up was stopped.
 */
export function cancelWarming(userId: string): boolean {
	const now = Date.now()

	for (const [id, expiry] of pendingCancels) {
		if (expiry <= now) {
			pendingCancels.delete(id)
		}
	}

	const controller = controllers.get(userId)

	if (controller === undefined) {
		pendingCancels.set(userId, now + PENDING_CANCEL_MS)

		return false
	}

	controller.abort()

	return true
}

/** Forgets a held cancel: a new import starts, which a cancel meant for the last one mustn't touch. */
export function clearPendingCancel(userId: string): void {
	pendingCancels.delete(userId)
}

/**
 * Forgets a cancel held since before `since` (ms): the engine's import that started then, whose
 * warm-up starts now, is not what it was meant for (`clearPendingCancel`, said after the save).
 */
export function clearPendingCancelBefore(userId: string, since: number): void {
	const expiry = pendingCancels.get(userId)

	if (expiry !== undefined && expiry - PENDING_CANCEL_MS < since) {
		pendingCancels.delete(userId)
	}
}

/** Progress of the user's import warm-up, or null when none is running. */
export function warmingProgress(userId: string): ImportProgress | null {
	return ownerStartedAt(userId) === undefined ? null : (progressByUser.get(userId) ?? STARTING)
}

/**
 * Runs `warm` for the user, exposing its progress through `warmingProgress` until it settles, so
 * feed pages can show the import instead of fetching the same channels inline. The row is written
 * synchronously before `warm` starts, so a page opened right after the import response sees it.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function trackWarming(
	userId: string,
	warm: Warm,
	// oxlint-disable-next-line eslint/no-empty-function
	onProgress: OnProgress = () => {},
): Promise<void> {
	const startedAt = new Date()
	db.insert(importWarmupsTable)
		.values({ userId, startedAt })
		.onConflictDoUpdate({ target: importWarmupsTable.userId, set: { startedAt } })
		.run()

	return run(userId, startedAt, warm, onProgress)
}

/**
 * Restarts every warm-up a previous process didn't finish. Called once on startup by the jobs
 * module; `warm` resolves the user itself, since only the id is stored.
 */
export function resumeWarmups(
	warm: (userId: string, onProgress: OnProgress, signal: AbortSignal) => Promise<void>,
): void {
	for (const { userId, startedAt } of db.select().from(importWarmupsTable).all()) {
		invariant.log(`[import] resuming warm-up for ${userId}`)
		run(
			userId,
			startedAt,
			// oxlint-disable-next-line typescript/promise-function-async
			(onProgress, signal) => warm(userId, onProgress, signal),
			// oxlint-disable-next-line eslint/no-empty-function
			() => {},
		).catch((error) => {
			invariant.error(`[import] resumed warm-up for ${userId} failed:`, error)
		})
	}
}

// oxlint-disable-next-line eslint/max-params
async function run(
	userId: string,
	startedAt: Date,
	warm: Warm,
	onProgress: OnProgress,
): Promise<void> {
	// A newer import for the same user replaces the row; from then on it owns progress and cleanup.
	// oxlint-disable-next-line eslint/func-style
	const owned = () => ownerStartedAt(userId) === startedAt.getTime()
	const controller = new AbortController()
	const cancelBy = pendingCancels.get(userId) ?? 0

	pendingCancels.delete(userId)

	if (cancelBy > Date.now()) {
		controller.abort()
	}

	progressByUser.set(userId, STARTING)
	controllers.set(userId, controller)

	try {
		await warm((progress) => {
			if (owned()) {
				progressByUser.set(userId, progress)
			}

			onProgress(progress)
		}, controller.signal)
	} finally {
		if (owned()) {
			progressByUser.delete(userId)

			if (controllers.get(userId) === controller) {
				controllers.delete(userId)
			}
		}

		db.delete(importWarmupsTable)
			.where(
				and(eq(importWarmupsTable.userId, userId), eq(importWarmupsTable.startedAt, startedAt)),
			)
			.run()
	}
}

function ownerStartedAt(userId: string): number | undefined {
	return db
		.select({ startedAt: importWarmupsTable.startedAt })
		.from(importWarmupsTable)
		.where(eq(importWarmupsTable.userId, userId))
		.get()
		?.startedAt.getTime()
}

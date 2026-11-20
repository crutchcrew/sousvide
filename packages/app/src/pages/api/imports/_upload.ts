import { file, type BunFile } from 'bun'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'

import { createHistoryGate } from '#/features/import/server/history-gate'
import { TakeoutFormatError, UnrecognizedFormatError } from '#/features/import/server/takeout'
import { HttpError, type ErrorBody } from '#/server/http'
import { IMPORT_LIMITS, saveBodyLimited } from '#/server/limits'
import type { User } from '#/server/user'

import type { ImportKind } from '../../../lib/imports'

/** The app's standard error body, `{ error: { code, message } }`. */
export function fail(status: number, code: string, message: string): Response {
	return Response.json({ error: { code, message } } satisfies ErrorBody, { status })
}

/** What a failure means for the library: a read changed nothing; a save may have written part of the file before it failed. */
export type Effect = 'read' | 'save'

// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function failure(error: unknown, kind: ImportKind, effect: Effect = 'save'): Response {
	if (error instanceof HttpError) {
		return fail(error.status, error.code, error.message)
	}

	/* The client cancelled and went away before anything was saved. */
	if (error instanceof DOMException && error.name === 'AbortError') {
		return new Response(null, { status: 499 })
	}

	/* In a file-first import no parser claiming the content is a state of its own, not a read error. */
	if (kind === 'auto' && error instanceof UnrecognizedFormatError) {
		return fail(422, 'UNRECOGNIZED_FORMAT', 'Data format is not recognized')
	}

	if (error instanceof TakeoutFormatError) {
		return fail(400, 'INVALID_TAKEOUT', error.message)
	}

	invariant.error(`[import] ${kind} failed:`, error)

	return effect === 'read'
		? fail(500, 'IMPORT_FAILED', 'Reading the file failed. Nothing was added')
		: fail(
				500,
				'IMPORT_FAILED',
				'Import failed. Whatever was saved before the error stays; importing the file again adds the rest',
			)
}

export interface UploadRequest {
	user: User
	request: Request
	kind: ImportKind
	maxBytes: number
	/**
	 * A read that changes nothing. A newer read by the same user takes its place (the person chose
	 * another file), where any other upload is refused while the user has one running.
	 */
	reads?: boolean
}

/**
 * The newest read of each user. `released` settles once every read up to this one has let go of the
 * user's gate, not merely once this one ended: a read that was replaced while it waited never held the
 * gate, so ending it says nothing about the read that does.
 */
interface Read {
	controller: AbortController
	released: Promise<unknown>
}

const reading = new Map<string, Read>()

/** How long a replacement waits for the read it replaces to let go: that read is bounded by the size cap. */
const SUPERSEDE_WAIT_MS = 20_000

/** Settles when `released` does, when the wait runs out, or as soon as one of `signals` is aborted. */
async function untilReleased(released: Promise<unknown>, signals: AbortSignal[]): Promise<void> {
	const stop = new AbortController()
	const expired = Promise.withResolvers<null>()

	const timer = setTimeout(() => {
		expired.resolve(null)
	}, SUPERSEDE_WAIT_MS)

	const aborted = new Promise<null>((resolve) => {
		const any = AbortSignal.any(signals)

		if (any.aborted) {
			resolve(null)
		}

		any.addEventListener(
			'abort',
			() => {
				resolve(null)
			},
			{ signal: stop.signal },
		)
	})

	try {
		await Promise.race([released, expired.promise, aborted])
	} finally {
		clearTimeout(timer)
		stop.abort()
	}
}

const historyGate = createHistoryGate(IMPORT_LIMITS.concurrentHistory)

/**
 * Streams an upload to disk, within `maxBytes` whatever Content-Length claims, before claiming one
 * of the processing slots, then hands the file to `handle`. One such request per user at a time and
 * a few across the instance: the parsed file is held in memory, so these bound what a handful of
 * users can pin. The temporary file is removed afterwards, so nothing of an upload is kept.
 */
export async function withUpload(
	{ user, request, kind, maxBytes, reads = false }: UploadRequest,
	handle: (upload: BunFile, signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
	const own = new AbortController()
	const done = Promise.withResolvers<undefined>()
	const previous = reads ? reading.get(user.id) : undefined

	/*
	 * Take the place of the newest read before waiting for it, so a still newer file replaces this one
	 * while it waits. The read replaced is told to stop; this one runs once the gate is free.
	 */
	const mine: Read = {
		controller: own,
		released:
			previous === undefined ? done.promise : Promise.all([previous.released, done.promise]),
	}

	if (reads) {
		previous?.controller.abort(new DOMException('Replaced by another file', 'AbortError'))
		reading.set(user.id, mine)
	}

	try {
		if (previous !== undefined) {
			await untilReleased(previous.released, [own.signal, request.signal])

			/* Replaced or disconnected while waiting: nothing was claimed, so nothing is released. */
			if (own.signal.aborted || request.signal.aborted) {
				return new Response(null, { status: 499 })
			}
		}

		return await claimAndHandle({ user, request, kind, maxBytes, reads }, own, handle)
	} finally {
		done.resolve()

		// oxlint-disable-next-line eslint/no-void -- Intentional fire-and-forget: no-floating-promises requires void.
		void mine.released.then(() => {
			if (reading.get(user.id) === mine) {
				reading.delete(user.id)
			}
		})
	}
}

async function claimAndHandle(
	{ user, request, kind, maxBytes, reads = false }: UploadRequest,
	own: AbortController,
	handle: (upload: BunFile, signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
	const releaseUser = historyGate.claimUser(user.id)

	if (!releaseUser) {
		return fail(
			409,
			'IMPORT_IN_PROGRESS',
			'A history import is already running. Wait for it to finish',
		)
	}

	const tempFile = file(join(tmpdir(), `sousvide-import-${crypto.randomUUID()}.json`))

	try {
		// oxlint-disable-next-line typescript/no-non-null-assertion
		await saveBodyLimited(request, maxBytes, tempFile.name!)
		const releaseSlot = historyGate.claimSlot()

		if (!releaseSlot) {
			const response = fail(
				503,
				'IMPORT_BUSY',
				'Too many history imports are running. Try again shortly',
			)

			response.headers.set('Retry-After', String(IMPORT_LIMITS.busyRetryAfterSec))

			return response
		}

		try {
			return await handle(tempFile, AbortSignal.any([request.signal, own.signal]))
		} finally {
			releaseSlot()
		}
	} catch (error) {
		return failure(error, kind, reads ? 'read' : 'save')
	} finally {
		// oxlint-disable-next-line eslint/no-empty-function
		await tempFile.delete().catch(() => {})
		releaseUser()
	}
}

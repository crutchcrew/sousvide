import type { BunFile } from 'bun'

import type { APIRoute } from 'astro'

import { invalidateRecommendationPool } from '#/features/feed/server/feed'
import {
	importExport,
	importTakeout,
	importUpload,
	parseUpload,
	sectionsFound,
} from '#/features/import/server/file'
import { importHistory, importPlaylists, importSubscriptions } from '#/features/import/server/store'
import {
	parsePlaylist,
	parseSubscriptions,
	parseWatchHistory,
	TakeoutFormatError,
	type ParsedPlaylist,
} from '#/features/import/server/takeout'
import { HttpError, route } from '#/server/http'
import { clearPendingCancel } from '#/server/import-warming'
import { BODY_LIMITS, limitBody } from '#/server/limits'
import type { User } from '#/server/user'

import {
	isImportKind,
	isImportSection,
	type ImportKind,
	type ImportResult,
	type ImportSection,
} from '../../../lib/imports'
import { fail, failure, withUpload } from './_upload'
import { warmAfterImport, warmingResponse } from './_warm'

/** Request body limits; watch history is by far the largest takeout file. */
const MAX_BODY_SIZE: Record<ImportKind, number> = {
	subscriptions: BODY_LIMITS.import + BODY_LIMITS.multipartOverhead,
	playlists: BODY_LIMITS.importBatch + BODY_LIMITS.multipartOverhead,
	history: BODY_LIMITS.history,
	file: BODY_LIMITS.history,
	takeout: BODY_LIMITS.history,
	auto: BODY_LIMITS.history,
}

const MAX_PLAYLIST_FILES = 200

/**
 * The kinds of data a confirming `auto` import asks for (`?types=subscriptions,history`). An empty
 * or unknown choice is refused rather than read as "everything".
 */
function selectedSections(request: Request): ImportSection[] | null {
	const requested = (new URL(request.url).searchParams.get('types') ?? '').split(',')
	const chosen = requested.filter((value) => value !== '')

	if (chosen.length === 0 || !chosen.every((value) => isImportSection(value))) {
		return null
	}

	return [...new Set(chosen.filter((value) => isImportSection(value)))]
}

/** Imported ratings change the same recommendation seeds as a rating on the watch page. */
function afterImport(user: User, request: Request, result: ImportResult): Response {
	const { subscriptions, liked, dislikes } = result.sections ?? {}

	if ((liked?.added ?? 0) + (dislikes?.added ?? 0) > 0) {
		invalidateRecommendationPool(user.id)
	}

	const saved = subscriptions ? subscriptions.added + subscriptions.existing : 0

	return warmingResponse(result, warmingFor(user, request, saved))
}

/** Warms the feed after an import that saved subscriptions. */
function warmingFor(user: User, request: Request, saved: number) {
	return async (onProgress: Parameters<typeof warmAfterImport>[1]) => {
		if (!request.signal.aborted && saved > 0) {
			await warmAfterImport(user, onProgress)
		}
	}
}

/**
 * The confirming request of a file-first import. The upload is recognized and parsed again here, so
 * what is saved is what this request's server read: the client's earlier preview and its counts are
 * never trusted. Only the chosen kinds are written, and each must really be in the file.
 */
async function importChosen(
	{ user, request }: { user: User; request: Request },
	upload: BunFile,
	selected: ImportSection[],
): Promise<Response> {
	const parsed = await parseUpload(upload, request.signal)
	const found = sectionsFound(parsed)
	const missing = selected.find((section) => !found.includes(section))

	if (missing !== undefined) {
		return fail(400, 'TYPE_NOT_IN_FILE', `This file has no ${missing} to import`)
	}

	const result = await importUpload(user.id, parsed, { selected, signal: request.signal })

	return afterImport(user, request, result)
}

/** Stream history and other-app uploads to disk before claiming a processing slot. */
async function importHistoryUpload(
	user: User,
	request: Request,
	kind: 'history' | 'file' | 'takeout' | 'auto',
): Promise<Response> {
	/* The choice is checked before a byte of the file is saved. */
	const selected = kind === 'auto' ? selectedSections(request) : null

	if (kind === 'auto' && selected === null) {
		return fail(400, 'NO_TYPES_SELECTED', 'Select at least one kind of data to import')
	}

	const response = await withUpload(
		{ user, request, kind, maxBytes: MAX_BODY_SIZE[kind] },
		async (tempFile) => {
			if (kind === 'auto' && selected !== null) {
				const chosen = await importChosen({ user, request }, tempFile, selected)

				return chosen
			}

			if (kind === 'file' || kind === 'takeout') {
				const result = await (kind === 'file'
					? importExport(user.id, await tempFile.bytes(), request.signal)
					: importTakeout(user.id, tempFile, request.signal))

				return afterImport(user, request, result)
			}

			const { items, skipped } = await parseWatchHistory(tempFile.stream(), request.signal)

			request.signal.throwIfAborted()

			const { capped, ...counts } = await importHistory(user.id, items)

			return Response.json({ ...counts, skipped: skipped + capped, errors: [] })
		},
	)

	return response
}

// oxlint-disable-next-line eslint/complexity, eslint/max-statements
async function handleImport({
	params,
	request,
	user,
}: {
	params: Record<string, string | undefined>
	request: Request
	user: User
}): Promise<Response> {
	if (!isImportKind(params.kind)) {
		return fail(404, 'UNKNOWN_IMPORT', 'Unknown import type')
	}

	const { kind } = params

	/* A cancel held for the previous import must not cancel this one. */
	clearPendingCancel(user.id)

	if (kind === 'history' || kind === 'file' || kind === 'takeout' || kind === 'auto') {
		return importHistoryUpload(user, request, kind)
	}

	let files: File[]

	try {
		// The cap applies while the body streams in, whatever Content-Length claims.
		const form = await new Response(await limitBody(request, MAX_BODY_SIZE[kind]), {
			headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
		}).formData()

		files = form.getAll('files').filter((value) => value instanceof File)
	} catch (error) {
		return error instanceof HttpError
			? failure(error, kind)
			: fail(400, 'INVALID_UPLOAD', 'Invalid upload')
	}

	if (files.length === 0) {
		return fail(400, 'NO_FILES', 'Choose a file to import')
	}

	if (kind !== 'playlists' && files.length > 1) {
		return fail(400, 'TOO_MANY_FILES', 'Import one file at a time')
	}

	if (files.length > MAX_PLAYLIST_FILES) {
		return fail(400, 'TOO_MANY_FILES', `Too many files (max ${MAX_PLAYLIST_FILES})`)
	}

	// File caps exclude the multipart framing allowance.
	const oversized = files.find((upload) => upload.size > BODY_LIMITS.import)

	if (oversized) {
		return failure(
			new HttpError(413, 'FILE_TOO_LARGE', `“${oversized.name}” is too large for a ${kind} import`),
			kind,
		)
	}

	if (files.reduce((total, upload) => total + upload.size, 0) > BODY_LIMITS.importBatch) {
		return fail(413, 'BODY_TOO_LARGE', 'Import files are too large for one batch')
	}

	try {
		switch (kind) {
			case 'subscriptions': {
				const { items, skipped } = parseSubscriptions(await files[0].text())

				request.signal.throwIfAborted()

				const result = { ...(await importSubscriptions(user.id, items)), skipped, errors: [] }

				return warmingResponse(result, async (onProgress) => {
					if (!request.signal.aborted) {
						await warmAfterImport(user, onProgress)
					}
				})
			}

			case 'playlists': {
				const playlists: ParsedPlaylist[] = []
				const errors: string[] = []
				let skipped = 0

				for (const upload of files) {
					try {
						// oxlint-disable-next-line eslint/no-await-in-loop
						const parsed = parsePlaylist(upload.name, await upload.text())

						// oxlint-disable-next-line eslint/max-depth
						if (!parsed) {
							errors.push(`“${upload.name}” is the playlist index; upload the “… videos” files`)
							continue
						}

						playlists.push(parsed.playlist)
						skipped += parsed.skipped
					} catch (error) {
						// oxlint-disable-next-line eslint/max-depth
						if (!(error instanceof TakeoutFormatError)) {
							throw error
						}

						errors.push(error.message)
					}
				}

				if (playlists.length === 0) {
					return fail(400, 'INVALID_TAKEOUT', errors.join('\n'))
				}

				request.signal.throwIfAborted()

				return Response.json({ ...(await importPlaylists(user.id, playlists)), skipped, errors })
			}

			default: {
				throw new Error(`Unexpected import kind: ${kind satisfies never}`)
			}
		}
	} catch (error) {
		return failure(error, kind)
	}
}

/**
 * `POST /api/imports/<kind>`: imports an upload into the caller's library. `subscriptions` and
 * `playlists` take multipart `files`; `history`, `file`, `takeout` and `auto` take the file as the
 * raw body. An import that warms feeds answers newline-delimited JSON: the saved result first, then
 * its progress.
 */
export const POST: APIRoute = route.authorized('user', handleImport, { noStore: true })

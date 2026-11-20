import {
	IMPORT_SECTIONS,
	type ImportPreview,
	type ImportResult,
	type ImportSection,
} from '#/lib/imports'

import { NoTakeoutDataError, UnrecognizedFormatError } from './format-errors'
import { MissingNewPipeDatabaseError, type ParsedExport } from './formats/common'
import { parseExport } from './formats/detect'
import { importHistory, importPlaylists, importSubscriptions } from './store'
import {
	parsePlaylist,
	parseSubscriptions,
	parseWatchHistory,
	TakeoutFormatError,
	type ParsedPlaylist,
} from './takeout'
import { HTML_HISTORY } from './takeout-entries'
import { readTakeoutZip } from './takeout-zip'

/** Parse every section before writing; each section then commits on its own, as with the Takeout kinds. */
export async function importExport(
	userId: string,
	bytes: Uint8Array,
	signal?: AbortSignal,
): Promise<ImportResult> {
	const parsed = await parseExport(bytes)

	signal?.throwIfAborted()

	return importParsed(userId, parsed)
}

/** What an upload held, parsed but not yet written anywhere, plus the files in it that couldn't be read. */
export interface ParsedUpload extends ParsedExport {
	errors: string[]
}

/** A ZIP's first bytes, whatever the file is called. */
async function isZip(source: Blob): Promise<boolean> {
	const head = new TextDecoder().decode(await source.slice(0, 4).arrayBuffer())

	return head === 'PK\u0003\u0004'
}

/** The whole Google Takeout `.zip`, or loose Takeout files packed as one: all three kinds of data. */
async function parseTakeout(source: Blob, signal?: AbortSignal): Promise<ParsedUpload> {
	const archive = await readTakeoutZip(source)
	const errors: string[] = []
	const playlists: ParsedPlaylist[] = []
	let playlistsSkipped = 0

	for (const { name, csv } of archive.playlists) {
		try {
			const parsed = parsePlaylist(name, csv)

			// The playlist index lists no videos.
			if (parsed) {
				playlists.push(parsed.playlist)
				playlistsSkipped += parsed.skipped
			}
		} catch (error) {
			if (!(error instanceof TakeoutFormatError)) {
				throw error
			}

			errors.push(error.message)
		}
	}

	if (archive.history === null && archive.htmlHistory) {
		errors.push(HTML_HISTORY)
	}

	return {
		format: 'Google Takeout',
		subscriptions:
			archive.subscriptions === null
				? { items: [], skipped: 0 }
				: parseSubscriptions(archive.subscriptions),
		playlists: { items: playlists, skipped: playlistsSkipped },
		history:
			archive.history === null
				? { items: [], skipped: 0 }
				: await parseWatchHistory(archive.history, signal),
		errors,
	}
}

/**
 * Recognizes an upload from its contents alone (never its name or type) and parses it with the
 * parser of the format found, writing nothing. A ZIP is a Takeout when it holds Takeout's files or
 * its `Takeout/` folder, and otherwise a NewPipe database; anything else goes through `parseExport`. `UnrecognizedFormatError`
 * means no parser claims the content; another `TakeoutFormatError` means one did and couldn't read it.
 */
export async function parseUpload(source: Blob, signal?: AbortSignal): Promise<ParsedUpload> {
	if (await isZip(source)) {
		try {
			return await parseTakeout(source, signal)
		} catch (error) {
			/* A Takeout without YouTube data is not another app's export: its own message is the answer. */
			if (!(error instanceof NoTakeoutDataError) || error.fromTakeout) {
				throw error
			}
		}

		signal?.throwIfAborted()

		try {
			return { ...(await parseExport(new Uint8Array(await source.arrayBuffer()))), errors: [] }
		} catch (error) {
			/* Only the absence of the database says "not a NewPipe export"; a damaged one is a read error. */
			throw error instanceof MissingNewPipeDatabaseError
				? new UnrecognizedFormatError(error.message)
				: error
		}
	}

	signal?.throwIfAborted()

	return { ...(await parseExport(new Uint8Array(await source.arrayBuffer()))), errors: [] }
}

/** How much of each kind of data an upload holds, for the confirmation step. Pure: nothing is written. */
export function previewOf(parsed: ParsedUpload): ImportPreview {
	return {
		format: parsed.format,
		counts: {
			subscriptions: parsed.subscriptions.items.length,
			playlists: parsed.playlists.items.length,
			history: parsed.history.items.length,
		},
		errors: parsed.errors,
	}
}

/** The kinds of data a parsed upload really holds; a selection may only name these. */
export function sectionsFound(parsed: ParsedUpload): ImportSection[] {
	const { counts } = previewOf(parsed)

	return IMPORT_SECTIONS.filter((section) => counts[section] > 0)
}

/**
 * Writes the chosen kinds of data from an upload that was parsed in this very request, so what is
 * saved is what the server read, whatever a client claimed to have seen. Kinds not chosen are not touched.
 */
export async function importUpload(
	userId: string,
	parsed: ParsedUpload,
	{ selected, signal }: { selected: readonly ImportSection[]; signal?: AbortSignal },
): Promise<ImportResult> {
	/*
	 * The last point to stop: a client that left before this has saved nothing. Once rows are
	 * written they stay, as with every import; leaving later only stops the warm-up.
	 */
	signal?.throwIfAborted()

	return { ...(await importParsed(userId, parsed, selected)), errors: parsed.errors }
}

async function importParsed(
	userId: string,
	parsed: ParsedExport,
	selected: readonly ImportSection[] = IMPORT_SECTIONS,
): Promise<ImportResult> {
	const none = { added: 0, existing: 0 }

	const subscriptions = {
		...(selected.includes('subscriptions')
			? await importSubscriptions(userId, parsed.subscriptions.items)
			: none),
		skipped: selected.includes('subscriptions') ? parsed.subscriptions.skipped : 0,
	}

	const playlists = {
		...(selected.includes('playlists')
			? await importPlaylists(userId, parsed.playlists.items)
			: { ...none, playlists: 0 }),
		skipped: selected.includes('playlists') ? parsed.playlists.skipped : 0,
	}

	const { capped, ...historyCounts } = selected.includes('history')
		? await importHistory(
				userId,
				parsed.history.items,
				parsed.format === 'Invidious' ? 'insert-only' : 'latest',
			)
		: { ...none, capped: 0 }

	const history = {
		...historyCounts,
		skipped: selected.includes('history') ? parsed.history.skipped + capped : 0,
	}

	const sections = { subscriptions, playlists, history }

	return {
		format: parsed.format,
		sections,
		playlists: playlists.playlists,
		added: subscriptions.added + playlists.added + history.added,
		existing: subscriptions.existing + playlists.existing + history.existing,
		skipped: subscriptions.skipped + playlists.skipped + history.skipped,
		errors: [],
	}
}

/** The whole Google Takeout `.zip`: subscriptions, playlists and watch history in one import. */
export async function importTakeout(
	userId: string,
	source: Blob,
	signal?: AbortSignal,
): Promise<ImportResult> {
	const parsed = await parseTakeout(source, signal)

	return importUpload(userId, parsed, { selected: IMPORT_SECTIONS, signal })
}

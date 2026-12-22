import {
	IMPORT_SECTIONS,
	type ImportPreview,
	type ImportResult,
	type ImportSection,
} from '#/lib/imports'
import { systemPlaylistTitle } from '#/server/db/schema/library'

import { NoTakeoutDataError, UnrecognizedFormatError } from './format-errors'
import { MissingNewPipeDatabaseError, type ParsedExport } from './formats/common'
import { parseExport } from './formats/detect'
import { isZip } from './formats/zip'
import { backupOf, type Backup } from './playlist'
import { importHistory, importPlaylists, importSubscriptions } from './store'
import {
	importDislikes,
	importHiddenChannels,
	importHiddenVideos,
	type ImportCounts,
} from './store-rows'
import {
	parsePlaylist,
	parseSubscriptions,
	parseWatchHistory,
	TakeoutFormatError,
	type Parsed,
	type ParsedPlaylist,
	type ParsedPlaylistVideo,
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
			watchLater: parsed.watchLater?.items.length,
			liked: parsed.liked?.items.length,
			dislikes: parsed.dislikes?.items.length,
			hiddenChannels: parsed.hiddenChannels?.items.length,
			hiddenVideos: parsed.hiddenVideos?.items.length,
		},
		positions:
			parsed.format === 'TubeHaus'
				? parsed.history.items.filter(
						(entry) => entry.progress !== undefined && entry.progress !== null,
					).length
				: undefined,
		errors: parsed.errors,
	}
}

/** The kinds of data a parsed upload really holds; a selection may only name these. */
export function sectionsFound(parsed: ParsedUpload): ImportSection[] {
	const { counts } = previewOf(parsed)

	return IMPORT_SECTIONS.filter((section) => (counts[section] ?? 0) > 0)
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
	const none = { added: 0, existing: 0, skipped: 0 }

	const backup = backupOf(parsed.format)

	async function save<T>(
		section: ImportSection,
		data: Parsed<T>,
		write: (id: string, items: T[]) => Promise<ImportCounts & { skipped?: number }>,
	) {
		if (!selected.includes(section)) {
			return none
		}

		const counts = await write(userId, data.items)

		return { ...counts, skipped: data.skipped + (counts.skipped ?? 0) }
	}

	const subscriptions = await save('subscriptions', parsed.subscriptions, importSubscriptions)

	const history = await save('history', parsed.history, async (id, entries) => {
		const { capped, ...counts } = await importHistory(
			id,
			entries,
			parsed.format === 'Invidious' ? 'insert-only' : 'latest',
		)

		return { ...counts, skipped: capped }
	})

	const playlists = selected.includes('playlists')
		? {
				...(await importPlaylists(userId, parsed.playlists.items, backup)),
				skipped: parsed.playlists.skipped,
			}
		: { ...none, playlists: 0 }

	const sections: NonNullable<ImportResult['sections']> = { subscriptions, playlists, history }

	if (parsed.watchLater) {
		sections.watchLater = await save(
			'watchLater',
			parsed.watchLater,
			builtIn('watch_later', backup),
		)
	}

	if (parsed.liked) {
		sections.liked = await save('liked', parsed.liked, builtIn('liked', backup))
	}

	if (parsed.dislikes) {
		sections.dislikes = await save('dislikes', parsed.dislikes, async (id, videos) =>
			importDislikes(id, videos, backup),
		)
	}

	if (parsed.hiddenChannels) {
		sections.hiddenChannels = await save(
			'hiddenChannels',
			parsed.hiddenChannels,
			importHiddenChannels,
		)
	}

	if (parsed.hiddenVideos) {
		sections.hiddenVideos = await save('hiddenVideos', parsed.hiddenVideos, importHiddenVideos)
	}

	const result: ImportResult = {
		format: parsed.format,
		sections,
		playlists: playlists.playlists,
		...none,
		errors: [],
	}

	for (const counts of Object.values(sections)) {
		result.added += counts.added
		result.existing += counts.existing
		result.skipped += counts.skipped
	}

	return result
}

/** The backup offers each built-in playlist separately, with a count of its videos. */
function builtIn(kind: 'watch_later' | 'liked', backup: Backup) {
	return async (userId: string, videos: ParsedPlaylistVideo[]): Promise<ImportCounts> => {
		if (videos.length === 0) {
			return { added: 0, existing: 0 }
		}

		const { added, existing } = await importPlaylists(
			userId,
			[{ kind, title: systemPlaylistTitle(kind), videos }],
			backup,
		)

		return { added, existing }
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

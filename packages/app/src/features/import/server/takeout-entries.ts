import { SNIFF_BYTES, takeoutKind } from '#/lib/takeout-content'

import { NoTakeoutDataError } from './format-errors'
import { TakeoutFormatError } from './takeout'

/*
 * Which entries of an archive are the YouTube files of a Google Takeout. Takeout names its files in
 * the account's language. The English names are taken by path; when an archive has none of them, its
 * `.csv` and `.json` entries are recognized by how they begin.
 */

const MAX_PLAYLIST_FILES = 200

/** Entries opened to see what they hold: room for the most playlists an import takes, and YouTube's other files. */
const MAX_SNIFFED = 1000

/** Said for a history exported as HTML: beside what was read, or alone when the archive holds nothing else. */
export const HTML_HISTORY =
	'The watch history in this archive is HTML, which can’t be imported. Export it from Google Takeout again with JSON as the history format'

type Kind = 'subscriptions' | 'playlist' | 'history' | 'htmlHistory'

interface Named {
	name: string
}

export interface SelectedEntries<Entry> {
	subscriptions: Entry | null
	playlists: Entry[]
	history: Entry | null
	/** The archive has the watch history as HTML, Takeout's default format, which is not read. */
	htmlHistory: boolean
}

/** Opens an entry's content without a size cap of its own: only its start is read. */
type Open<Entry> = (entry: Entry) => Promise<ReadableStream<Uint8Array>>

/** Takeout puts every product under one `Takeout/` folder, in every language. */
function fromTakeout(entries: Named[]): boolean {
	return entries.some((entry) => entry.name.startsWith('Takeout/'))
}

export function baseName(name: string): string {
	return name.split('/').at(-1) ?? name
}

const YOUTUBE_HTML = /^Takeout\/[^/]*YouTube[^/]*\/[^/]+\/[^/]+\.html$/iu

function classify(name: string): Kind | null {
	const parts = name.split('/')
	const file = (parts.at(-1) ?? '').toLowerCase()
	const folder = (parts.at(-2) ?? '').toLowerCase()

	if (file === 'subscriptions.csv' && folder === 'subscriptions') {
		return 'subscriptions'
	}

	if (file.endsWith('.csv') && folder === 'playlists') {
		return 'playlist'
	}

	if (file === 'watch-history.json' && folder === 'history') {
		return 'history'
	}

	if (file === 'watch-history.html' && folder === 'history') {
		return 'htmlHistory'
	}

	/* In another language: nothing but the history is HTML in YouTube's folder. The search history is known by its English name. */
	if (YOUTUBE_HTML.test(name) && file !== 'search-history.html') {
		return 'htmlHistory'
	}

	return null
}

const DATA_FILE = /\.(?:csv|json)$/iu

/** YouTube's folder in a Takeout: the brand is the one part of a path that is not translated. */
const YOUTUBE_FOLDER = /^Takeout\/[^/]*YouTube[^/]*\//iu

/**
 * The entries worth opening to see what they are. A Takeout of every Google product holds
 * thousands of other `.json` and `.csv` files, and "My Activity" has a second copy of the watch
 * history, so in a Takeout only YouTube's folder is looked at. Loose files zipped without the
 * `Takeout/` folder are all looked at.
 */
function sniffable<Entry extends Named>(entries: Entry[]): Entry[] {
	const data = entries.filter((entry) => DATA_FILE.test(entry.name))
	const youtube = data.filter((entry) => YOUTUBE_FOLDER.test(entry.name))

	return (fromTakeout(entries) ? youtube : data).slice(0, MAX_SNIFFED)
}

/** The start of an entry as text; empty for an entry that can't be read, which is then no Takeout file. */
async function head<Entry>(entry: Entry, open: Open<Entry>): Promise<string> {
	const chunks: Uint8Array<ArrayBuffer>[] = []
	let length = 0

	try {
		const stream = await open(entry)
		const reader = stream.getReader()

		while (length < SNIFF_BYTES) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- chunks of one stream come in order
			const { done, value } = await reader.read()

			if (done) {
				break
			}

			chunks.push(new Uint8Array(value))
			length += value.length
		}

		await reader.cancel()
	} catch (error) {
		if (!(error instanceof TakeoutFormatError)) {
			throw error
		}

		return ''
	}

	const bytes = await new Blob(chunks).slice(0, SNIFF_BYTES).arrayBuffer()

	return new TextDecoder().decode(bytes)
}

/** The archive's YouTube files by kind: by Takeout's English paths, or else by content. */
async function findEntries<Entry extends Named>(
	entries: Entry[],
	open: Open<Entry>,
): Promise<Record<Kind, Entry[]>> {
	const found: Record<Kind, Entry[]> = {
		subscriptions: [],
		playlist: [],
		history: [],
		htmlHistory: [],
	}

	for (const entry of entries) {
		const kind = classify(entry.name)

		if (kind !== null) {
			found[kind].push(entry)
		}
	}

	if (found.subscriptions.length + found.playlist.length + found.history.length > 0) {
		return found
	}

	for (const entry of sniffable(entries)) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- one entry is open at a time
		const kind = takeoutKind(await head(entry, open))

		if (kind !== null) {
			found[kind].push(entry)
		}
	}

	return found
}

/** Picks the files to read and rejects ambiguous archives before any of them is read whole. */
export async function selectEntries<Entry extends Named>(
	entries: Entry[],
	open: Open<Entry>,
): Promise<SelectedEntries<Entry>> {
	const found = await findEntries(entries, open)

	if (found.subscriptions.length > 1) {
		throw new TakeoutFormatError('The archive has more than one subscriptions.csv')
	}

	if (found.history.length > 1) {
		throw new TakeoutFormatError('The archive has more than one watch-history.json')
	}

	if (found.playlist.length > MAX_PLAYLIST_FILES) {
		throw new TakeoutFormatError(`The archive has more than ${MAX_PLAYLIST_FILES} playlists`)
	}

	const names = found.playlist.map((entry) => baseName(entry.name))

	if (new Set(names).size !== names.length) {
		throw new TakeoutFormatError('The archive has two playlist files with the same name')
	}

	if (found.subscriptions.length + found.playlist.length + found.history.length === 0) {
		if (found.htmlHistory.length > 0) {
			throw new TakeoutFormatError(HTML_HISTORY)
		}

		throw new NoTakeoutDataError(
			'No YouTube data found in this archive. Choose “YouTube and YouTube Music” when you export from Google Takeout',
			fromTakeout(entries),
		)
	}

	return {
		subscriptions: found.subscriptions[0] ?? null,
		playlists: found.playlist,
		history: found.history[0] ?? null,
		htmlHistory: found.htmlHistory.length > 0,
	}
}

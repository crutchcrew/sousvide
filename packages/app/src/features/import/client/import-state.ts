/*
 * The wording and rules of the file-first import, apart from its markup: what is supported, how a
 * recognized file is described, which kinds of data are offered, and what the action is called.
 */

import { IMPORT_SECTIONS, type ImportPreview, type ImportSection } from '#/lib/imports'

/** The apps, this one included, whose exports the server really recognizes; the idle copy lists exactly these. */
export const PROVIDERS = 'sousvide, Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube and OPML'

export const ACCEPT = '.zip,.json,.csv,.db,.opml,.xml'

export const ACCEPT_LABEL = '.zip .json .csv .db .opml .xml'

/** Where a Google Takeout is made; the idle copy links to it beside the steps for an export that imports. */
export const TAKEOUT_URL = 'https://takeout.google.com'

/** Where an unrecognized file is reported; the issue forms open there and nothing is posted. */
export const ISSUES_URL = 'https://github.com/crutchcrew/sousvide/issues/new'

/** The server's cap for one upload (`BODY_LIMITS.history`), for feedback before a file is sent. */
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

export const SECTION_LABELS: Record<ImportSection, string> = {
	subscriptions: 'Subscriptions',
	playlists: 'Playlists',
	history: 'Watch history',
	watchLater: 'Watch later',
	liked: 'Liked videos',
	dislikes: 'Dislikes',
	hiddenChannels: 'Hidden channels',
	hiddenVideos: 'Hidden videos',
}

const NOUNS: Record<ImportSection, [one: string, many: string]> = {
	subscriptions: ['channel', 'channels'],
	playlists: ['playlist', 'playlists'],
	history: ['video', 'videos'],
	watchLater: ['video', 'videos'],
	liked: ['video', 'videos'],
	dislikes: ['video', 'videos'],
	hiddenChannels: ['channel', 'channels'],
	hiddenVideos: ['video', 'videos'],
}

/** "142 channels", "1 playlist", "2,310 videos". */
export function countText(section: ImportSection, count: number): string {
	const [one, many] = NOUNS[section]

	return `${new Intl.NumberFormat('en').format(count)} ${count === 1 ? one : many}`
}

/** "12 KB", "3 MB". */
export function formatSize(bytes: number): string {
	const MB = 1024 * 1024

	return bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.round(bytes / MB)} MB`
}

/** Only the kinds of data the file holds, with a count above zero, in the order they are shown. */
export function foundSections(preview: ImportPreview): ImportSection[] {
	return IMPORT_SECTIONS.filter((section) => (preview.counts[section] ?? 0) > 0)
}

/** Which kinds start selected for a file: every one it holds. Rebuilt for each new file. */
export function initialSelection(preview: ImportPreview): ImportSection[] {
	return foundSections(preview)
}

/** The action's text: one kind is imported implicitly and named, several are chosen. */
export function importLabel(found: readonly ImportSection[]): string {
	const [only] = found

	return found.length === 1 ? `Import ${SECTION_LABELS[only].toLowerCase()}` : 'Import selected'
}

/** "133 added · 6 already there · 3 skipped". */
export function reportLine(counts: { added: number; existing: number; skipped: number }): string {
	return `${counts.added} added · ${counts.existing} already there · ${counts.skipped} skipped`
}

/**
 * Loose Takeout files (the CSVs, `watch-history.json`) and several files at once are packed into
 * one ZIP in the browser, so the server sees one upload either way. A single other file, such as an
 * Invidious JSON, a NewPipe or FreeTube export, an OPML or a ZIP, is sent as it is.
 */
export function needsPacking(files: readonly { name: string }[]): boolean {
	if (files.length !== 1) {
		return true
	}

	const name = files[0]?.name.toLowerCase() ?? ''

	return name.endsWith('.csv') || name === 'watch-history.json'
}

/** What the file box calls the upload: the file's name, or how many files were packed. */
export function uploadName(files: readonly { name: string }[]): string {
	return files.length === 1 ? (files[0]?.name ?? '') : `${files.length} files`
}

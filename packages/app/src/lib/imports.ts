export const IMPORT_KINDS = [
	'subscriptions',
	'playlists',
	'history',
	'file',
	'takeout',
	'auto',
] as const

export type ImportKind = (typeof IMPORT_KINDS)[number]

export const IMPORT_TITLES: Record<ImportKind, string> = {
	subscriptions: 'Subscriptions',
	playlists: 'Playlists',
	history: 'Watch history',
	file: 'sousvide backup or another app (TubeHaus, Invidious, NewPipe, FreeTube, OPML)',
	takeout: 'Google Takeout',
	auto: 'Any supported export',
}

export function isImportKind(value: string | undefined): value is ImportKind {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	return IMPORT_KINDS.includes(value as ImportKind)
}

/** The kinds of data an export can hold, and so the choices when importing one. */
export const IMPORT_SECTIONS = [
	'subscriptions',
	'playlists',
	'history',
	'watchLater',
	'liked',
	'dislikes',
	'hiddenChannels',
	'hiddenVideos',
] as const

export type ImportSection = (typeof IMPORT_SECTIONS)[number]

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

/** The original three counts are always present. Formats can offer more choices. */
type BySection<T> = Record<'subscriptions' | 'playlists' | 'history', T> &
	Partial<Record<ImportSection, T>>

export function isImportSection(value: string): value is ImportSection {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	return IMPORT_SECTIONS.includes(value as ImportSection)
}

/** Reads a `types` parameter, a comma-separated list. Null when it names nothing, or anything unknown. */
export function parseSections(types: string): ImportSection[] | null {
	const requested = types.split(',').filter((value) => value !== '')
	const sections = requested.filter((value) => isImportSection(value))

	return sections.length === 0 || sections.length < requested.length ? null : [...new Set(sections)]
}

/**
 * What `POST /api/imports/preview` found in a file, without importing anything: the format the
 * server recognized from the contents and how much of each kind of data it holds.
 */
export interface ImportPreview {
	/** The source application, such as "Google Takeout" or "NewPipe". */
	format: string
	counts: BySection<number>
	/** Positions travel with watch history, never as a second copy of the same watch. */
	positions?: number
	/** Files inside the upload that couldn't be read although the rest could. */
	errors: string[]
}

/** JSON body returned by `POST /api/imports/:kind` on success. */
export interface ImportResult {
	/** Content-detected source application for a file import. */
	format?: string
	sections?: BySection<{ added: number; existing: number; skipped: number; playlists?: number }>
	/** Playlists touched; only set when importing playlists. */
	playlists?: number
	added: number
	existing: number
	skipped: number
	/** Files that were rejected while others succeeded (playlists only). */
	errors: string[]
}

/** What a subscriptions import is warming after its rows are saved. */
export type ImportProgress = { phase: 'channels'; done: number; total: number } | { phase: 'feed' }

/**
 * NDJSON lines streamed by `POST /api/imports/subscriptions`: the saved result first, then
 * progress while channels and feeds are fetched ahead of the user's first visit, then `ready`.
 */
export type ImportEvent =
	| { type: 'result'; result: ImportResult }
	| { type: 'progress'; progress: ImportProgress }
	| { type: 'ready' }

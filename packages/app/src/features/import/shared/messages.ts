import type { PluralMessage } from '#/lib/plural'

/** The counts the import shows: what a file holds, how many files were picked, and what was imported. */
export type ImportMessages = Record<
	'channels' | 'playlists' | 'videos' | 'positions' | 'files' | 'added' | 'existing' | 'skipped',
	PluralMessage
>

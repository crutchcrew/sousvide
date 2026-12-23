import type { ImportSection } from './imports'

/** Whether a format's file has room for a kind of data; the reason it hasn't is shown to the user. */
export type ExportSupport = { held: true } | { held: false; reason: string }

export interface ExportFormat {
	title: string
	/** A sentence or two shown with the format: what to do with the file, or what an app does with it. */
	note?: string
	sections: Record<ImportSection, ExportSupport>
}

const HELD: ExportSupport = { held: true }

/*
 * Every format a library can be exported to. The picker, `GET /api/exports/[format]` and the docs
 * follow from this table, and `features/export/server/registry.ts` has the writer of each. The
 * comments keep the place of the formats still to come (#136).
 */
const FORMATS = {
	sousvide: {
		title: 'sousvide backup',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: HELD,
			hiddenChannels: HELD,
			hiddenVideos: HELD,
		},
	},

	takeout: {
		title: 'Google Takeout',
		note: 'The same files as in a Takeout from Google, which many apps can import. YouTube itself can’t. Most apps take the files one by one, so unpack the ZIP first.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: { held: false, reason: 'A Takeout has no dislikes.' },
			hiddenChannels: { held: false, reason: 'A Takeout has no hidden channels.' },
			hiddenVideos: { held: false, reason: 'A Takeout has no hidden videos.' },
		},
	},

	freetube: {
		title: 'FreeTube',
		note: 'Unpack the ZIP first: FreeTube imports subscriptions, playlists and history from separate files. Liked videos go to Favorites.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: { held: false, reason: 'FreeTube has no dislikes.' },
			hiddenChannels: {
				held: false,
				reason: 'FreeTube keeps hidden channels in its settings, not in these files.',
			},
			hiddenVideos: { held: false, reason: 'FreeTube has no hidden videos.' },
		},
	},

	// `invidious`

	// `tubehaus`

	// `newpipe`

	// `piped`

	// `opml`
} satisfies Record<string, ExportFormat>

export type ExportFormatId = keyof typeof FORMATS

export const EXPORT_FORMATS: Record<ExportFormatId, ExportFormat> = FORMATS

export function isExportFormat(value: string | undefined): value is ExportFormatId {
	return value !== undefined && Object.hasOwn(EXPORT_FORMATS, value)
}

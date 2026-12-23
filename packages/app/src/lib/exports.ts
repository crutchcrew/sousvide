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

const SUBSCRIPTIONS_ONLY: ExportSupport = {
	held: false,
	reason: 'This file holds only subscriptions.',
}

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

	// `takeout`

	// `freetube`

	// `invidious`

	// `tubehaus`

	newpipe: {
		title: 'NewPipe',
		note: 'Importing this file replaces everything in NewPipe except its settings, also the kinds of data you leave out here. Export from NewPipe first to keep a copy. It needs NewPipe 0.27 or later.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: { held: false, reason: 'NewPipe has no ratings.' },
			hiddenChannels: { held: false, reason: 'NewPipe can’t hide channels.' },
			hiddenVideos: { held: false, reason: 'NewPipe can’t hide single videos.' },
		},
	},

	'newpipe-subscriptions': {
		title: 'NewPipe subscriptions',
		note: 'Importing this file adds to the subscriptions NewPipe has and replaces nothing.',
		sections: {
			subscriptions: HELD,
			playlists: SUBSCRIPTIONS_ONLY,
			history: SUBSCRIPTIONS_ONLY,
			watchLater: SUBSCRIPTIONS_ONLY,
			liked: SUBSCRIPTIONS_ONLY,
			dislikes: SUBSCRIPTIONS_ONLY,
			hiddenChannels: SUBSCRIPTIONS_ONLY,
			hiddenVideos: SUBSCRIPTIONS_ONLY,
		},
	},

	piped: {
		title: 'Piped',
		note: 'Piped can’t open a ZIP, so unpack this one first. Then import subscriptions.json on Piped’s Subscriptions page and playlists.json on its Playlists page.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: { held: false, reason: 'Piped keeps no history in your account.' },
			watchLater: HELD,
			liked: HELD,
			dislikes: { held: false, reason: 'Piped has no ratings.' },
			hiddenChannels: { held: false, reason: 'Piped can’t hide channels.' },
			hiddenVideos: { held: false, reason: 'Piped can’t hide single videos.' },
		},
	},

	// `opml`
} satisfies Record<string, ExportFormat>

export type ExportFormatId = keyof typeof FORMATS

export const EXPORT_FORMATS: Record<ExportFormatId, ExportFormat> = FORMATS

export function isExportFormat(value: string | undefined): value is ExportFormatId {
	return value !== undefined && Object.hasOwn(EXPORT_FORMATS, value)
}

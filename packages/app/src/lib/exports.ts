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

function missing(reason: string): ExportSupport {
	return { held: false, reason }
}

const SUBSCRIPTIONS_ONLY = missing('An OPML file has only subscriptions.')

const NEWPIPE_SUBSCRIPTIONS_ONLY = missing('This file has only subscriptions.')

/*
 * Every format a library can be exported to. The picker, `GET /api/exports/[format]` and the docs
 * follow from this table, and `features/export/server/registry.ts` has the writer of each. The
 * comments keep the place of the formats still to come (#136).
 */
const FORMATS = {
	sousvide: {
		title: 'sousvide backup',
		note: 'Subscription groups are not in the backup yet.',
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
		note: 'The files of a Google Takeout, which many apps import. Most take them one at a time, so unpack the ZIP first. YouTube itself can’t import them. Watch positions are left out.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('A Takeout has no dislikes.'),
			hiddenChannels: missing('A Takeout has no hidden channels.'),
			hiddenVideos: missing('A Takeout has no hidden videos.'),
		},
	},

	freetube: {
		title: 'FreeTube',
		note: 'Unpack the ZIP first, then open Settings → Data in FreeTube and import each file on its own: profiles as subscriptions, then playlists and history. Liked videos go to Favorites. Playlist privacy is left out.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('FreeTube has no dislikes.'),
			hiddenChannels: missing(
				'FreeTube keeps hidden channels in its settings, not in these files.',
			),
			hiddenVideos: missing('FreeTube has no hidden videos.'),
		},
	},

	invidious: {
		title: 'Invidious',
		note: 'In Invidious, open Settings → Import/export data and choose Import Invidious JSON data. Liked videos and Watch later become private playlists, and a playlist over 500 videos is split. Watch times and positions are left out.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('Invidious has no dislikes.'),
			hiddenChannels: missing('Invidious has no hidden channels.'),
			hiddenVideos: missing('Invidious has no hidden videos.'),
		},
	},

	tubehaus: {
		title: 'TubeHaus',
		note: 'Liked videos and Watch later become playlists, and a playlist over 5,000 videos is split. Watch times, positions, and playlist descriptions and privacy are left out. TubeHaus keeps the newest 20,000 videos of a history.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('The file TubeHaus imports has no place for dislikes.'),
			hiddenChannels: missing('The file TubeHaus imports has no place for hidden channels.'),
			hiddenVideos: missing('The file TubeHaus imports has no place for hidden videos.'),
		},
	},

	newpipe: {
		title: 'NewPipe',
		note: 'Importing this file replaces all subscriptions, history and playlists in NewPipe, even the kinds you leave out here. To keep what NewPipe has, import its export into sousvide first. In NewPipe 0.27 or later, open Settings → Backup and restore, choose Export database to keep a copy, then Import database.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: HELD,
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('NewPipe has no dislikes.'),
			hiddenChannels: missing('NewPipe has no hidden channels.'),
			hiddenVideos: missing('NewPipe has no hidden videos.'),
		},
	},

	'newpipe-subscriptions': {
		title: 'NewPipe subscriptions',
		note: 'Importing this file adds to the subscriptions in NewPipe and replaces nothing. In NewPipe, open Settings → Backup and restore and choose Import subscriptions.',
		sections: {
			subscriptions: HELD,
			playlists: NEWPIPE_SUBSCRIPTIONS_ONLY,
			history: NEWPIPE_SUBSCRIPTIONS_ONLY,
			watchLater: NEWPIPE_SUBSCRIPTIONS_ONLY,
			liked: NEWPIPE_SUBSCRIPTIONS_ONLY,
			dislikes: NEWPIPE_SUBSCRIPTIONS_ONLY,
			hiddenChannels: NEWPIPE_SUBSCRIPTIONS_ONLY,
			hiddenVideos: NEWPIPE_SUBSCRIPTIONS_ONLY,
		},
	},

	piped: {
		title: 'Piped',
		note: 'Piped can’t open a ZIP, so unpack this one first. Then import subscriptions.json on Piped’s Subscriptions page and playlists.json on its Playlists page. Liked videos and Watch later become playlists.',
		sections: {
			subscriptions: HELD,
			playlists: HELD,
			history: missing('Piped keeps no history in your account.'),
			watchLater: HELD,
			liked: HELD,
			dislikes: missing('Piped has no dislikes.'),
			hiddenChannels: missing('Piped has no hidden channels.'),
			hiddenVideos: missing('Piped has no hidden videos.'),
		},
	},

	opml: {
		title: 'OPML',
		note: 'A list of channels for feed readers, and for any app that imports subscriptions as OPML.',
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
} satisfies Record<string, ExportFormat>

export type ExportFormatId = keyof typeof FORMATS

export const EXPORT_FORMATS: Record<ExportFormatId, ExportFormat> = FORMATS

export function isExportFormat(value: string | undefined): value is ExportFormatId {
	return value !== undefined && Object.hasOwn(EXPORT_FORMATS, value)
}

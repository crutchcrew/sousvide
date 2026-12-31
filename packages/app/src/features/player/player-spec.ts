import { invariant } from '@crutchcrew/invariant'
import type { PlayerSpec } from '@sousvide/player'
import type { Chapter } from '@sousvide/player/chapters'

import type { Preferences } from '#/server/db/schema/users'
import type { User } from '#/server/user'

import type { WatchDocument, WatchPreferences } from './api'

/** What the player needs for one video, as plain data. `locale` is the page's, so it isn't here. */
export interface WatchPlayerSpec extends Pick<
	WatchPreferences,
	| 'autoplay'
	| 'seekStep'
	| 'keyboardShortcuts'
	| 'quality'
	| 'cellularQuality'
	| 'minimumQuality'
	| 'playbackDiagnostics'
> {
	spec: PlayerSpec
	isAuthenticated: boolean
	recordHistory: boolean
	savePosition: boolean
	/** Public mode, anonymous: the signed ticket `/player/*` requires. */
	ticket: string | null
	chapters: Chapter[]
	/** Null when SponsorBlock is off. */
	sponsorblock: WatchPreferences['sponsorblockCategories'] | null
	segmentsOnHover: boolean
}

/** The preferences that only count for an account. */
type AccountPreferences = Pick<
	Preferences,
	'watchHistory' | 'savePlayerPosition' | 'playbackDiagnostics'
>

function buildSpec(
	{ id, video, viewer, preferences }: WatchDocument,
	account: AccountPreferences | null,
	ticket: string | null,
): WatchPlayerSpec {
	invariant(video && preferences, 'The player needs the video and preferences parts')

	/* Account users persist to the server; guests keep browser positions. */
	const savePosition = account === null || (account.watchHistory && account.savePlayerPosition)

	return {
		spec: {
			videoId: id,
			type: video.type,
			title: video.title,
			poster: video.thumbnails.maxresdefault,
			storyboard: video.storyboard,
			heatmap: video.heatmap,
			captions: video.captions,
			resumePosition: savePosition ? (viewer?.progress ?? null) : null,
		},
		isAuthenticated: account !== null,
		recordHistory: account?.watchHistory ?? false,
		savePosition,
		playbackDiagnostics: account?.playbackDiagnostics ?? false,
		ticket,
		chapters: video.chapters,
		seekStep: preferences.seekStep,
		keyboardShortcuts: preferences.keyboardShortcuts,
		autoplay: preferences.autoplay,
		quality: preferences.quality,
		cellularQuality: preferences.cellularQuality,
		minimumQuality: preferences.minimumQuality,
		sponsorblock: preferences.sponsorblock ? preferences.sponsorblockCategories : null,
		segmentsOnHover: preferences.sponsorblockSegmentsOnHover,
	}
}

/** The spec the watch page renders. Its document carries no ticket: the page mints one only when it shows a player. */
export function watchPlayerSpec(
	watch: WatchDocument,
	user: Pick<User, 'preferences'> | null,
	ticket: string | null,
): WatchPlayerSpec {
	return buildSpec(watch, user?.preferences ?? null, ticket)
}

/** The same spec from the whole document `GET /api/watch/<id>` answers, for a video that loads without a page. */
export function playerSpecFromDocument(document: WatchDocument): WatchPlayerSpec {
	/* `viewer` is null for an anonymous caller, but also when the part failed for a signed-in one. */
	const signedIn = Boolean(document.viewer) || document.errors.viewer !== undefined

	return buildSpec(
		document,
		signedIn ? (document.preferences ?? null) : null,
		document.ticket ?? null,
	)
}

/** The spec for an inline `<script type="application/json">`, which a `<` in a title could otherwise end. */
export function playerSpecJson(spec: WatchPlayerSpec): string {
	return JSON.stringify(spec).replaceAll('<', String.raw`\u003c`)
}

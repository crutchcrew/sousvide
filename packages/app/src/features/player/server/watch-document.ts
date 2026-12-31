import type { Protocol } from '@sousvide/player/playback'

import type { User } from '#/server/user'

import { WATCH_PARTS, type WatchDocument, type WatchPart, type WatchPartError } from '../api'
import { warmUpPlaybackClient } from './innertube'
import { warmUpPoTokens } from './po-token'
import { createDeadlines, WATCH_BUDGET_MS } from './watch-budget'
import {
	relatedPart,
	signedImages,
	videoPart,
	viewerPart,
	watchPreferences,
	type PickRelated,
	type WatchContext,
	type WatchImages,
} from './watch-parts'
import { partError, playbackError, playbackPart } from './watch-playback'
import {
	channelPart,
	countsPart,
	dearrowPart,
	segmentsPart,
	startSlowLookups,
} from './watch-slow-parts'
import { NoVideoError, watchSources, type WatchFailure } from './watch-sources'

/** The parts that load the video document whatever else was asked for. */
const DOCUMENT_PARTS: readonly WatchPart[] = ['video', 'channel', 'related']

/** What the gate decided for this request (`watchGate` in ticket-gate.ts). */
export interface WatchGate {
	/** The value of the `ticket` part. */
	ticket: string | null
	/** Parts the caller may not have: each is null in the document, with this error. */
	refused: Partial<Record<WatchPart, WatchPartError>>
	/** Seconds until the player bucket has room again, when it is why parts were refused. */
	retryAfter?: number
}

/*
 * What the document takes from other features. A feature never imports another
 * (`boundaries.ts`), so the route and the page hand these in (`pages/api/watch/_lookups.ts`).
 */
export interface WatchLookups<Teaser> {
	/** `playlistsContaining` of the library feature. */
	playlists: (userId: string, videoId: string) => string[]
	/** The comments teaser from the store; null before a first import. */
	comments: (videoId: string, images: { origin: string; now: number }) => Teaser | null
}

export interface WatchOptions<Teaser> {
	/** Default: every part. */
	parts?: readonly WatchPart[]
	/** The protocol the player asks for; the best one for the video otherwise. */
	protocol?: Protocol
	/** Default: no ticket and nothing refused, which is right for a signed-in caller. */
	gate?: WatchGate
	/** Default: `WATCH_BUDGET_MS`. */
	budgetMs?: number
	/** For the signed media and image URLs. `now` is unix seconds. */
	origin: string
	now?: number
	/** Default: signed `/vi/` and `/ggpht/` URLs, as an API document carries them. */
	images?: WatchImages
	/** For a caller that shows one recommendation. Default: `related` has them all. */
	pickRelated?: PickRelated
	lookups: WatchLookups<Teaser>
}

/**
 * Runs the parts of one document: `undefined` for a part nobody asked for, null for one the gate
 * refused or that failed, with its error in `errors`. The video's own failure (`NoVideoError`) is
 * not a part's: it is rethrown and fails the document.
 */
function partRunner(context: WatchContext, asked: readonly WatchPart[], gate: WatchGate) {
	const errors: WatchDocument['errors'] = { ...gate.refused }

	async function run<Arguments extends unknown[], Value>(
		part: WatchPart,
		load: (...parameters: Arguments) => Promise<Value> | Value,
		...parameters: Arguments
	): Promise<Value | null | undefined> {
		if (!asked.includes(part)) {
			return undefined
		}

		if (gate.refused[part] !== undefined) {
			return null
		}

		try {
			return await load(...parameters)
		} catch (error) {
			if (error instanceof NoVideoError) {
				throw error
			}

			errors[part] =
				part === 'playback'
					? await playbackError(context, error)
					: partError(context.videoId, part, error)

			return null
		}
	}

	return {
		errors,
		run,
		wants: (part: WatchPart) => asked.includes(part) && gate.refused[part] === undefined,
	}
}

/**
 * The watch document: everything the watch screen and the player need, part by part
 * ("Watch" in the API reference). The page calls this directly and `GET /api/watch/<id>` serves it.
 *
 * - Every part loads at once, and the lookups parts share (the video info, the video document,
 *   `/next`) run once, when the first part asks: a refresh of one part pays for nothing else.
 * - A part that fails is null with its error in `errors`. Only the video itself failing fails the
 *   document: that is the return value (`WatchFailure`), not a part error.
 * - SponsorBlock, DeArrow, the dislike count and the channel page get `budgetMs`, and a live count is taken
 *   only if it is in when the rest is. A part left behind is listed in `pending` and keeps loading
 *   into the cache. A request for nothing but those parts waits for them (`watch-budget.ts`).
 * - The gate is the caller's: `gate.refused` names the parts this caller may not have.
 */
export async function loadWatchDocument<Teaser>(
	videoId: string,
	viewer: User | null,
	options: WatchOptions<Teaser>,
): Promise<WatchDocument<Teaser> | WatchFailure> {
	const started = performance.now()
	const { origin, protocol, lookups, budgetMs = WATCH_BUDGET_MS } = options
	const now = options.now ?? Math.floor(Date.now() / 1000)
	const asked = options.parts ?? WATCH_PARTS
	const gate = options.gate ?? { ticket: null, refused: {} }
	const preferences = watchPreferences(viewer)
	const deadlines = createDeadlines(asked, { budgetMs, started })

	const context: WatchContext = {
		videoId,
		viewer,
		origin,
		now,
		images: options.images ?? signedImages(origin, now),
		sources: watchSources(videoId, viewer, {
			withDocument: DOCUMENT_PARTS.some((part) => asked.includes(part)),
		}),
	}

	const { errors, run, wants } = partRunner(context, asked, gate)

	const slow = startSlowLookups(context, preferences, {
		channel: wants('channel'),
		counts: wants('counts'),
		segments: wants('segments'),
		dearrow: wants('dearrow'),
	})

	if (wants('video')) {
		// The player asks for a PO token right away; have BotGuard running before it does.
		warmUpPoTokens()
		warmUpPlaybackClient()
	}

	try {
		const [video, viewerState, playback, related] = await Promise.all([
			run('video', videoPart, context),
			run('viewer', viewerPart, context, lookups.playlists),
			run('playback', playbackPart, context, protocol),
			run('related', relatedPart, context, deadlines, options.pickRelated),
			/* What the slow parts share with the parts above, so their budget is measured after them too. */
			wants('counts') || wants('channel') ? context.sources.info() : null,
			wants('counts') ? context.sources.next() : null,
			wants('channel') ? context.sources.document().catch(() => null) : null,
		])

		const [channel, counts, segments, dearrow, comments] = await Promise.all([
			run('channel', channelPart, context, slow, deadlines),
			run('counts', countsPart, context, slow, deadlines),
			run('segments', segmentsPart, slow, deadlines),
			run('dearrow', dearrowPart, slow, deadlines),
			run('comments', lookups.comments, videoId, { origin, now }),
		])

		/* A part nobody asked for is `undefined`, which JSON leaves out. */
		return {
			id: videoId,
			video: video ?? undefined,
			channel,
			counts,
			viewer: viewerState,
			preferences: asked.includes('preferences') ? preferences : undefined,
			playback,
			ticket: asked.includes('ticket') ? gate.ticket : undefined,
			segments,
			dearrow,
			related,
			comments,
			pending: deadlines.missed(),
			errors,
		}
	} catch (error) {
		if (error instanceof NoVideoError) {
			return error.failure
		}

		throw error
	} finally {
		deadlines.clear()
	}
}

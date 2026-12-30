import { invariant } from '@crutchcrew/invariant'
import type { Chapter } from '@sousvide/player/chapters'
import type { PlayerHeatmap } from '@sousvide/player/heatmap'
import { Parser, YTNodes } from 'youtubei.js'

import { cachedFor, primeCached, recordYoutubeRequest } from './cache'
import { parseChatStart, type ChatStart } from './live-chat'
import { guard } from './upstream'
import { findNodes, object, text } from './video-document-next'
import type { JsonObject } from './video-document-types'
import { isVideoId, withTimeout, youtube, YOUTUBE_SEARCH_TIMEOUT_MS } from './youtube'

/** The slice of a like button node that like-count parsing reads. */
export interface LikeCountSource {
	like_count?: number
}

/** What the watch page needs from one `/next` response. */
export interface WatchNext {
	chapters: Chapter[]
	likeCount: number | null
	/** YouTube's "Made with AI" label is present. */
	aiLabel: boolean
	/** The "Most replayed" graph; null when YouTube has none for the video. */
	heatmap: PlayerHeatmap | null
	/** Where the chat of a live or a past stream starts, null without one. */
	chat: ChatStart | null
}

export const NO_WATCH_NEXT: WatchNext = {
	chapters: [],
	likeCount: null,
	aiLabel: false,
	heatmap: null,
	chat: null,
}

/** The slice of youtubei.js's `Marker` node that chapter parsing reads. */
export interface ChapterMarker {
	marker_key: string
	value: {
		chapters?: readonly {
			title: { toString: () => string }
			time_range_start_millis: number
		}[]
	}
}

const WATCH_NEXT_TTL_MS = 6 * 60 * 60_000

/*
 * A live chat's token is worth nothing once the stream ends, when `/next` names a replay instead. It
 * lives as long as the video document fetched with it can be served (10 minutes, and 10 more stale):
 * whatever loads that document again also renews this, so the watch page never asks `/next` for it.
 */
const LIVE_CHAT_TTL_MS = 20 * 60_000

function ttlFor({ chat }: WatchNext): number {
	return chat?.isReplay === false ? LIVE_CHAT_TTL_MS : WATCH_NEXT_TTL_MS
}

function chaptersFromMarker(marker: ChapterMarker | undefined): Chapter[] {
	const byStart = new Map<number, Chapter>()

	for (const chapter of marker?.value.chapters ?? []) {
		const start = Math.floor(chapter.time_range_start_millis / 1000)
		const title = chapter.title.toString().trim()

		if (Number.isFinite(start) && start >= 0 && title !== '' && !byStart.has(start)) {
			byStart.set(start, { title, start })
		}
	}

	return [...byStart.values()].toSorted((a, b) => a.start - b.start)
}

/**
 * Chapters from a `/next` markers map. Creator chapters win over auto-generated ones. YouTube
 * requires the first chapter at 0:00, so a list that starts later is rejected, as is one with
 * fewer than two chapters.
 */
export function parseChapters(markersMap: readonly ChapterMarker[] | null | undefined): Chapter[] {
	const markers = markersMap ?? []

	for (const key of ['DESCRIPTION_CHAPTERS', 'AUTO_CHAPTERS']) {
		const chapters = chaptersFromMarker(markers.find((marker) => marker.marker_key === key))

		if (chapters.length >= 2 && chapters[0]?.start === 0) {
			return chapters
		}
	}

	return []
}

/**
 * The like count from the like buttons of a `/next` response, the way youtubei.js fills
 * `basic_info.like_count`. youtubei.js parses a hidden or absent count to `NaN` or leaves it
 * undefined; neither is a count, so the result is `null` rather than 0.
 */
export function parseLikeCount(buttons: readonly LikeCountSource[]): number | null {
	for (const { like_count: count } of buttons) {
		if (count !== undefined && Number.isSafeInteger(count) && count >= 0) {
			return count
		}
	}

	return null
}

/*
 * YouTube's support article behind the "How this was made" section's AI text. The same section also
 * links "Auto-dubbed" (15569972) and "Captured with a camera" (15446725), so the section's header,
 * which is localized and has been reworded over time, is never matched.
 */
const AI_ARTICLE = /answer\/15447836(?!\d)/u

/**
 * Whether a raw `/next` response carries YouTube's AI label, from either of its two places: the
 * "How this was made" description section linking the AI support article, or the simple
 * info badge in the primary info row.
 */
export function parseAiLabel(next: JsonObject): boolean {
	const fromSection = findNodes(next, 'howThisWasMadeSectionViewModel').some((section) =>
		findNodes(object(section.bodyText), 'urlEndpoint').some((endpoint) =>
			AI_ARTICLE.test(text(endpoint.url)),
		),
	)

	return (
		fromSection ||
		findNodes(next, 'videoPrimaryInfoRenderer')
			.flatMap((info) => findNodes(info, 'metadataBadgeRenderer'))
			.some(
				(badge) =>
					badge.style === 'BADGE_STYLE_TYPE_SIMPLE' && object(badge.icon).iconType === 'INFO',
			)
	)
}

/** YouTube sends 100 markers; with fewer than this there is no graph to speak of. */
const MIN_HEAT_MARKERS = 10

/** The "Most replayed" graph from the markers entities of a `/next` response, or null without a usable one. */
function parseHeatmap(entities: readonly YTNodes.MacroMarkersListEntity[]): PlayerHeatmap | null {
	const entity = entities.find((candidate) => candidate.isHeatmap())

	const markers = (entity?.markers ?? [])
		.map((marker) => ({
			start: marker.time_range_start_millis / 1000,
			end: (marker.time_range_start_millis + marker.marker_duration_millis) / 1000,
			intensity: marker.heat_marker_intensity_score_normalized,
		}))
		.toSorted((a, b) => a.start - b.start)

	const first = markers.at(0)

	if (
		first === undefined ||
		markers.length < MIN_HEAT_MARKERS ||
		!markers.every((marker) => Object.values(marker).every((value) => Number.isFinite(value)))
	) {
		return null
	}

	const { start } = first
	const end = Math.max(...markers.map((marker) => marker.end))

	if (end <= start) {
		return null
	}

	const highest = markers.reduce((top, marker) => (marker.intensity > top.intensity ? marker : top))

	/* YouTube can label other high points of the graph too. The peak is the range around the highest one. */
	const peak = entity?.timed_marker_decorations
		.map((decoration) => ({
			start: decoration.visible_time_range_start_millis / 1000,
			end: decoration.visible_time_range_end_millis / 1000,
		}))
		.find((range) => range.start <= highest.start && highest.start < range.end)

	return {
		start,
		end,
		peak: peak ?? null,
		/* Three decimals are finer than a pixel of the graph, and the page carries every marker. */
		markers: markers.map((marker) => ({
			start: marker.start,
			intensity: Math.round(marker.intensity * 1000) / 1000,
		})),
	}
}

/**
 * Chapters, the like count, the AI label, the heatmap and the start of the chat from a raw `/next` response.
 * Parsed from the raw JSON rather than by `execute`: the AI label and the chat are read from it.
 */
export function parseWatchNext(next: JsonObject): WatchNext {
	const response = Parser.parseResponse(next)
	const aiLabel = parseAiLabel(next)
	const chat = parseChatStart(next)

	const likeButtons = [
		...(response.contents_memo?.getType(YTNodes.SegmentedLikeDislikeButtonView) ?? []),
		...(response.contents_memo?.getType(YTNodes.SegmentedLikeDislikeButton) ?? [])
			.map((button) => button.like_button)
			.filter((button) => button instanceof YTNodes.ToggleButton),
	]

	const likeCount = parseLikeCount(likeButtons)

	const heatmap = parseHeatmap(
		response.contents_memo?.getType(YTNodes.MacroMarkersListEntity) ?? [],
	)

	const overlays = response.player_overlays

	if (overlays?.is_node !== true) {
		return { chapters: [], likeCount, aiLabel, heatmap, chat }
	}

	const overlay = overlays.item()

	if (!(overlay instanceof YTNodes.PlayerOverlay)) {
		return { chapters: [], likeCount, aiLabel, heatmap, chat }
	}

	return {
		chapters: parseChapters(overlay.decorated_player_bar?.player_bar?.markers_map),
		likeCount,
		aiLabel,
		heatmap,
		chat,
	}
}

/**
 * Uncached `/next` fetch for chapters, the like count, the AI label and the heatmap. Calls `/next` only: `getInfo` would add
 * a second `/player` request to the playback latency path.
 */
export async function fetchWatchNext(videoId: string): Promise<WatchNext> {
	if (!isVideoId(videoId)) {
		throw new Error(`invalid video id: ${videoId}`)
	}

	const raw = await guard(
		'innertube-browse',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest(1)

			return withTimeout(
				// oxlint-disable-next-line unicorn/no-await-expression-member
				(async () => (await youtube()).actions.execute('/next', { videoId, parse: false }))(),
				YOUTUBE_SEARCH_TIMEOUT_MS,
			)
		},
		{ retry: true },
	)

	return parseWatchNext(raw.data)
}

function cacheKey(videoId: string): string {
	return `video:watch-next:${videoId}`
}

/**
 * Keeps what a `/next` response fetched for something else says about the video. The video
 * document fetches `/next` too, so a watch that loads both asks YouTube once: measured on
 * 2026-11-14, the second `/next` was the slowest lookup of a cold watch (575 to 992 ms). A response
 * that does not parse is left alone; `getWatchNext` then asks itself.
 */
export function primeWatchNext(videoId: string, next: JsonObject): void {
	try {
		const parsed = parseWatchNext(next)

		primeCached(cacheKey(videoId), ttlFor(parsed), parsed)
	} catch (error) {
		invariant.warn('[watch-next]', videoId, error)
	}
}

/** Chapters, like count, AI label, heatmap and chat for a video, cached for 6 h, or 20 minutes with a live chat. Any failure yields none. */
export async function getWatchNext(videoId: string): Promise<WatchNext> {
	if (!isVideoId(videoId)) {
		return NO_WATCH_NEXT
	}

	try {
		// oxlint-disable-next-line typescript/promise-function-async -- Returns the cached promise as is.
		return await cachedFor(cacheKey(videoId), ttlFor, () => fetchWatchNext(videoId))
	} catch (error) {
		invariant.warn('[watch-next]', videoId, error)

		return NO_WATCH_NEXT
	}
}

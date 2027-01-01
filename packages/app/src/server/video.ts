// oxlint-disable eslint/max-lines

import { createInvariant, invariant, type Invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import { eq } from 'drizzle-orm'
import { Utils, YTNodes } from 'youtubei.js'

import { isCalendarDay } from '#/lib/calendar-day'

import { withoutAislistChannels, type AislistOptions } from './aislist'
import { cached, recordYoutubeRequest } from './cache'
import { db as defaultDb } from './db'
import { channelsTable, videoDetailsTable, videosTable, type VideoType } from './db/schema/youtube'
import type { LibraryDb as Db } from './db/types'
import { upsertVideoInTx, type VideoInfo as LibraryVideoInfo } from './library'
import { guard } from './upstream'
import { notifyVideoFetched } from './video-fetched'
import {
	isBotCheck,
	isBotCheckReason,
	isPrivateReason,
	isVideoId,
	parseLockup,
	withTimeout,
	youtube,
	YOUTUBE_DEFAULT_TIMEOUT_MS,
	YOUTUBE_SEARCH_TIMEOUT_MS,
	YoutubeBlockedError,
	type LockupVideo,
} from './youtube'
import { retryOnNewAddress } from './youtube-proxy-retry'

const DAY_MS = 86_400_000

export interface RelatedVideo extends LockupVideo {
	uploadedAt: number
	channelId: string
	channelName: string
}

export interface VideoInfo {
	id: string
	title: string
	description: string
	/** Seconds. */
	duration: number
	views: number
	channelId: string
	channelName: string
	isLive: boolean
	type: VideoType
	scheduledAt: number | null
	publishedAt: number | null
	/** YouTube gave the day without a time, so `publishedAt` is its midnight in UTC and not an instant. */
	publishedDayOnly: boolean
	/**
	 * Always null from getVideoInfo: likes exist only in the /next request, which it
	 * deliberately omits to keep the request count low. The watch page fills it from
	 * the /next request it already makes for chapters (see watch-next.ts).
	 */
	likeCount: number | null
	membersOnly: boolean
	/** Playable by link but not listed by its channel; null when the response doesn't say. */
	unlisted: boolean | null
	/** Epoch ms when a live stream started; null for VODs, upcoming streams, and offline. */
	startedAt: number | null
	/** YouTube category (e.g. "Music", "Science & Technology"). Null when absent. */
	genre: string | null
	/**
	 * Video license string. Null when absent or when the youtubei.js parsed response
	 * does not surface it (PlayerMicroformat does not currently expose the `license`
	 * field from playerMicroformatRenderer; stored for forward compatibility).
	 */
	license: string | null
	/** False = not family friendly; true = family friendly; null = unknown/absent. */
	familySafe: boolean | null
	/**
	 * YouTube's "Made with AI" label. Always false from getVideoInfo, like the like count: only
	 * /next carries it, and the watch page fills it from the /next request it already makes.
	 */
	aiLabel: boolean
}

/**
 * Derives the VideoType from basic_info fields available on a player-only response.
 *
 * NOTE: shorts cannot be detected here. Stations are handled by a narrow metadata
 * fallback in getVideoInfo; LockupView STATION remains authoritative elsewhere.
 */
export function videoTypeFromBasicInfo(
	b: Pick<
		{ is_live?: boolean; is_upcoming?: boolean; is_live_content?: boolean },
		'is_live' | 'is_upcoming' | 'is_live_content'
	>,
): 'video' | 'livestream' | 'vod' {
	const isLive = b.is_live ?? false
	const isUpcoming = b.is_upcoming ?? false
	const isLiveContent = b.is_live_content ?? false

	if (isLive || (isUpcoming && isLiveContent)) {
		return 'livestream'
	}

	if (isLiveContent && !isUpcoming) {
		return 'vod'
	}

	return 'video'
}

/**
 * The player endpoint labels YouTube's branded Stations as ordinary live streams.
 * Until it exposes a structured Station signal, recognize the supplied Station by
 * its title suffix and its distinctive description opening. This intentionally narrow
 * fallback does not classify other live videos; LockupView STATION remains authoritative.
 */
function isKnownStationMetadata(title: string, description: string): boolean {
	return (
		// oxlint-disable-next-line eslint/require-unicode-regexp
		/[:：]\s*the station$/i.test(title.trim()) &&
		// oxlint-disable-next-line eslint/require-unicode-regexp
		/^Tune in to the .+ YouTube Station\. A non-stop stream of /i.test(description.trim())
	)
}

/**
 * A player response with no `videoDetails`: the video is gone (deleted or taken down; a private one
 * answers `LOGIN_REQUIRED`, see `isPrivateReason`). Distinct from members-only, which still has full metadata. Per PLAN.md, only
 * `playability_status.status === 'ERROR'` (with no details) counts — a bot check / rate-limit
 * response (e.g. `LOGIN_REQUIRED`, "confirm you're not a bot") must not be mistaken for it.
 * Exported for unit testing.
 */
export function isUnavailableInfo(
	basicInfo: { id?: string; channel?: unknown },
	status: string | undefined,
): boolean {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	return status === 'ERROR' && (!basicInfo.id || !basicInfo.channel)
}

const GONE_STATUS = type({ status: "'ERROR'" })

/**
 * A player status of `ERROR` makes youtubei.js throw from `getBasicInfo`, with that status as the
 * error's `info`, before there is a video info to hand to `isUnavailableInfo` (`MediaInfo`,
 * 18.3.0). Seen 2026-11-14 for `00000000000`, a well-formed id YouTube has no video for.
 */
function isGoneError(cause: unknown): boolean {
	return cause instanceof Utils.InnertubeError && GONE_STATUS.allows(cause.info)
}

/** Thrown by `fetchVideoInfoFromYoutube` when the player reports the video gone. */
export class UnavailableVideoError extends Error {
	public name = 'UnavailableVideoError'

	public constructor(videoId: string) {
		super(`video unavailable: ${videoId}`)
	}
}

/** Throws `UnavailableVideoError` for the video id the message callback returns. */
const unavailableInvariant: Invariant = createInvariant(UnavailableVideoError)

/** Maps `VideoInfo` to `library.ts`'s source-neutral VideoInfo. Exported for unit testing. */
export function videoInfoToLibraryVideoInfo(info: VideoInfo): LibraryVideoInfo {
	return {
		id: info.id,
		title: info.title,
		channelId: info.channelId,
		channelTitle: info.channelName,
		// The player is authoritative for video/livestream/vod; library.ts keeps short/station sticky.
		type: info.type,
		// `|| null` (not `??`): a members-only fetch has no views/duration, so both are 0 — treat
		// that as "unknown" so library.ts's COALESCE keeps an already-known value instead of
		// zeroing it out.
		duration: info.duration || null,
		views: info.views || null,
		publishedAt: info.publishedAt === null ? null : new Date(info.publishedAt),
		scheduledAt: info.scheduledAt === null ? null : new Date(info.scheduledAt),
		membersOnly: info.membersOnly,
		// A successful full player fetch is proof the video plays — heals a wrongly `unavailable` row.
		unavailable: false,
		unlisted: info.unlisted ?? undefined,
	}
}

/** Correct and persist the supplied branded Station even when metadata came from a cache. */
function normalizeStationInfo(info: VideoInfo, database: Db): VideoInfo {
	if (info.type === 'station' || !isKnownStationMetadata(info.title, info.description)) {
		return info
	}

	const stationInfo = { ...info, type: 'station' as const, isLive: true, startedAt: null }
	persistVideoInfo(stationInfo, database)

	return stationInfo
}

/**
 * A video's length in seconds as YouTube's cards show it. They and the microformat round it up; the
 * video details round it to the nearest second, so they can be a second short (seen 2026-12-31).
 * A microformat without a length parses as NaN.
 */
function lengthOf(microformat: YTNodes.PlayerMicroformat | null, detailsLength = 0): number {
	const length = microformat?.length_seconds ?? 0

	return length > 0 ? length : detailsLength
}

const HOUR = 60 * 60_000

const VIDEO_DETAILS_MAX_AGE = 6 * HOUR

/**
 * Fetches basic metadata for a video straight from YouTube's player-only endpoint. Exported so
 * `jobs/index.ts` (DATA-4) can wrap it in a per-item timeout when passing it to `backfillVideos` as
 * `fetch` — the InnerTube call itself has none.
 */
async function fetchVideoInfoFromYoutube(videoId: string): Promise<VideoInfo> {
	return retryOnNewAddress('metadata', async () => fetchVideoInfoOnce(videoId))
}

// oxlint-disable-next-line eslint/complexity
async function fetchVideoInfoOnce(videoId: string): Promise<VideoInfo> {
	// `getBasicInfo` calls the player endpoint, so its failures count against the player circuit and
	// a player outage doesn't degrade feeds.
	const info = await guard(
		'innertube-player',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(
				// oxlint-disable-next-line unicorn/no-await-expression-member
				(async () => (await youtube()).getBasicInfo(videoId))(),
				YOUTUBE_DEFAULT_TIMEOUT_MS,
			)
		},
		{ retry: true },
	).catch((error) => {
		unavailableInvariant(!isGoneError(error), () => videoId)

		throw error
	})

	const { basic_info } = info

	if (
		isBotCheck(
			info.playability_status?.status,
			basic_info.id !== undefined && basic_info.channel !== null,
		)
	) {
		const reason = info.playability_status?.reason

		unavailableInvariant(!isPrivateReason(reason), () => videoId)

		throw new YoutubeBlockedError(reason, isBotCheckReason(reason))
	}

	unavailableInvariant(
		!isUnavailableInfo(basic_info, info.playability_status?.status),
		() => videoId,
	)

	// NaN guard: members-only videos have no videoDetails.viewCount so
	// basic_info.view_count is NaN; `?? 0` does not catch NaN.
	const views = Number.isFinite(basic_info.view_count) ? (basic_info.view_count ?? 0) : 0

	const videoType = isKnownStationMetadata(
		basic_info.title ?? '',
		basic_info.short_description ?? '',
	)
		? 'station'
		: videoTypeFromBasicInfo(basic_info)

	const scheduledAt =
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		basic_info.is_upcoming && basic_info.start_timestamp
			? basic_info.start_timestamp.getTime()
			: null

	// For an active live stream, start_timestamp is when it went live (not scheduledAt, which is
	// only set while is_upcoming is true).
	const startedAt =
		(basic_info.is_live ?? false) && basic_info.start_timestamp
			? basic_info.start_timestamp.getTime()
			: null

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const microformat = info.page[0].microformat?.is(YTNodes.PlayerMicroformat)
		? info.page[0].microformat.as(YTNodes.PlayerMicroformat)
		: null

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const publishedAt = microformat?.publish_date ? Date.parse(microformat.publish_date) : null
	const publishedDayOnly = isCalendarDay(microformat?.publish_date ?? '')

	// `category` and is_family_safe are merged into basic_info by MediaInfo.
	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const genre = (info.basic_info.category as string | null | undefined) ?? null
	const familySafe = info.basic_info.is_family_safe ?? null
	// PlayerMicroformat does not currently parse the `license` field from
	// playerMicroformatRenderer; this cast reads it if a future youtubei.js version
	// adds it. Until then license is always null.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
	const license = (microformat as unknown as { license?: string } | null)?.license ?? null

	const errorScreen = info.playability_status?.error_screen

	const membersOnly =
		errorScreen?.is(YTNodes.PlayerLegacyDesktopYpcOffer) === true &&
		errorScreen.as(YTNodes.PlayerLegacyDesktopYpcOffer).offer_id === 'sponsors_only_video'

	return {
		// `basic_info.id` is narrowed to `string` by isUnavailableInfo above.
		// oxlint-disable-next-line typescript/no-non-null-assertion
		id: basic_info.id!,
		title: basic_info.title ?? '',
		description: basic_info.short_description ?? '',
		duration: lengthOf(microformat, basic_info.duration),
		views,
		// oxlint-disable-next-line typescript/no-non-null-assertion
		channelId: basic_info.channel!.id,
		// oxlint-disable-next-line typescript/no-non-null-assertion
		channelName: basic_info.channel!.name,
		isLive: basic_info.is_live ?? false,
		type: videoType,
		scheduledAt,
		publishedAt,
		publishedDayOnly,
		likeCount: null,
		membersOnly,
		unlisted: basic_info.is_unlisted ?? null,
		startedAt,
		genre,
		license,
		familySafe,
		aiLabel: false,
	}
}

/** Persists a fresh fetch: upserts `videos` and `video_details` in a single transaction. */
function persistVideoInfo(info: VideoInfo, database: Db): void {
	database.transaction((tx) => {
		// Without a date in the answer, `videos` keeps the stored one, so its flag stays too
		const stored =
			info.publishedAt === null
				? tx
						.select({ info: videoDetailsTable.info })
						.from(videoDetailsTable)
						.where(eq(videoDetailsTable.videoId, info.id))
						.get()
				: undefined

		const extraInfo = {
			genre: info.genre,
			license: info.license,
			familySafe: info.familySafe,
			publishedDayOnly:
				info.publishedAt === null ? stored?.info?.publishedDayOnly : info.publishedDayOnly,
		}

		upsertVideoInTx(videoInfoToLibraryVideoInfo(info), tx)
		tx.insert(videoDetailsTable)
			.values({
				videoId: info.id,
				description: info.description,
				info: extraInfo,
				fetchedAt: new Date(),
			})
			.onConflictDoUpdate({
				target: videoDetailsTable.videoId,
				set: { description: info.description, info: extraInfo, fetchedAt: new Date() },
			})
			.run()
	})
}

/**
 * Marks an already-known video unavailable. `updatedAt` is set too, so the row no longer looks
 * like an unfilled stub to the refresh job's backfill (`videos_stub WHERE updatedAt IS NULL`).
 * A no-op when the video has never been seen before — there's nothing safe to insert without a
 * channel id, so a never-seen unavailable video simply isn't recorded.
 */
function markVideoUnavailable(videoId: string, database: Db): void {
	database
		.update(videosTable)
		.set({ unavailable: true, updatedAt: new Date() })
		.where(eq(videosTable.id, videoId))
		.run()
}

/**
 * A DB row is used only when `video_details.fetchedAt` is fresh. Livestreams and stations are never
 * served from the DB: whether one is live can change at any moment (a station is a 24/7 stream, but
 * it can go offline), and no column records it, so their watches re-fetch to get `isLive` right.
 * Exported for unit testing.
 */
// oxlint-disable-next-line eslint/complexity
export async function readFreshVideo(
	videoId: string,
	database: Db,
): Promise<VideoInfo | 'unavailable' | null> {
	const row = database
		.select({ video: videosTable, details: videoDetailsTable, channel: channelsTable })
		.from(videosTable)
		.innerJoin(videoDetailsTable, eq(videoDetailsTable.videoId, videosTable.id))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(eq(videosTable.id, videoId))
		.get()

	if (row === undefined || row.video.type === 'livestream' || row.video.type === 'station') {
		return null
	}

	const age = Date.now() - row.details.fetchedAt.getTime()

	if (age >= VIDEO_DETAILS_MAX_AGE) {
		return null
	}

	if (row.video.unavailable) {
		return 'unavailable'
	}

	const extra = row.details.info
	const publishedAt = row.video.publishedAt?.getTime() ?? null

	return {
		id: row.video.id,
		title: row.video.title ?? '',
		description: row.details.description,
		duration: row.video.duration ?? 0,
		views: row.video.views ?? 0,
		channelId: row.video.channelId ?? '',
		channelName: row.channel?.title ?? '',
		isLive: false,
		type: row.video.type,
		scheduledAt: row.video.scheduledAt?.getTime() ?? null,
		publishedAt,
		// The feed may have replaced the day with the exact time since. A row from before the flag was
		// stored has none, and its midnight is taken for a day
		publishedDayOnly:
			extra?.publishedDayOnly !== false && publishedAt !== null && publishedAt % DAY_MS === 0,
		likeCount: null,
		membersOnly: row.video.membersOnly,
		unlisted: row.video.unlisted,
		startedAt: null,
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		genre: typeof extra?.genre === 'string' ? extra.genre : null,
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		license: typeof extra?.license === 'string' ? extra.license : null,
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		familySafe: typeof extra?.familySafe === 'boolean' ? extra.familySafe : null,
		aiLabel: false,
	}
}

/**
 * Fetches a video from YouTube and persists the result — or marks it unavailable — uncached: every
 * call hits the network. `getVideoInfo` wraps this with `cached()` for request-serving; the DATA-4
 * backfill job calls it directly so filling thousands of never-seen stubs doesn't leave a
 * `VideoInfo` cached in memory for the process lifetime. `fetch` is injectable for testing.
 */
export async function fillVideo(
	videoId: string,
	opts: { db: Db; fetch?: (videoId: string) => Promise<VideoInfo> },
): Promise<VideoInfo> {
	const fetchFromYoutube = opts.fetch ?? fetchVideoInfoFromYoutube

	try {
		const info = await fetchFromYoutube(videoId)
		persistVideoInfo(info, opts.db)

		return info
	} catch (error) {
		if (error instanceof UnavailableVideoError) {
			markVideoUnavailable(videoId, opts.db)
		}

		throw error
	}
}

/**
 * Basic metadata for a single video (title, description, channel, view count, ...).
 * Reads `videos` ⨝ `video_details` when the details are fresh (< 6h); otherwise fetches from the
 * player-only endpoint (which never touches comments or the watch-next feed) and upserts both.
 * `db` and `fetchFromYoutube` are injectable for testing without touching the network or the real DB.
 */
export async function getVideoInfo(
	videoId: string,
	opts?: { db?: Db; fetchFromYoutube?: (videoId: string) => Promise<VideoInfo> },
): Promise<VideoInfo> {
	invariant(isVideoId(videoId), () => `invalid video id: ${videoId}`)

	const database = opts?.db ?? defaultDb

	const info = await cached(`video:info:${videoId}`, 30 * 60_000, async () => {
		const fresh = await readFreshVideo(videoId, database)

		unavailableInvariant(fresh !== 'unavailable', () => videoId)

		if (fresh !== null) {
			return fresh
		}

		const fetched = await fillVideo(videoId, { db: database, fetch: opts?.fetchFromYoutube })
		notifyVideoFetched({ id: fetched.id, isLive: fetched.isLive })

		return fetched
	})

	return normalizeStationInfo(info, database)
}

/**
 * Anonymous watch-next ("related videos") feed for a video. Only plain videos and VODs are kept, and
 * channels on the AiSList are left out unless `hideAiChannels` is false. The cache keeps the full list; the
 * filter runs on every read.
 */
export async function getRelatedVideos(
	videoId: string,
	db: Db = defaultDb,
	{ hideAiChannels = true }: AislistOptions = {},
): Promise<RelatedVideo[]> {
	if (!isVideoId(videoId)) {
		throw new Error(`invalid video id: ${videoId}`)
	}

	const related = await cached(`video:related:${videoId}`, 6 * 60 * 60_000, async () => {
		const videos = await fetchRelatedVideos(videoId)

		return videos
	})

	return hideAiChannels ? withoutAislistChannels(related, (video) => video.channelId, db) : related
}

/** Uncached watch-next fetch for parser health checks. */
export async function fetchRelatedVideos(videoId: string): Promise<RelatedVideo[]> {
	if (!isVideoId(videoId)) {
		throw new Error(`invalid video id: ${videoId}`)
	}

	// `getInfo` hits both /player and /next, unlike getBasicInfo (/player only).
	const info = await guard(
		'innertube-next',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest(2)

			return withTimeout(
				// oxlint-disable-next-line unicorn/no-await-expression-member
				(async () => (await youtube()).getInfo(videoId))(),
				YOUTUBE_SEARCH_TIMEOUT_MS,
			)
		},
		{ retry: true },
	)

	return (info.watch_next_feed ?? []).flatMap((node) => {
		const video = parseLockup(node)

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (!video || video.uploadedAt === null || !video.channelId || !video.channelName) {
			return []
		}

		if (video.type !== 'video' && video.type !== 'vod') {
			return []
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		return [video as RelatedVideo]
	})
}

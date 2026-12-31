// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
// The module has its own `type` locals, so arktype's builder takes another name.
import { type as arkType } from 'arktype'
import { and, asc, desc, eq, gt, inArray, isNull, lt, notInArray, or } from 'drizzle-orm'
import { XMLParser } from 'fast-xml-parser'
import { Utils, YTNodes, type Helpers, type Misc } from 'youtubei.js'

import type { VideoType } from '#/lib/video-type'
import { cached, mapLimit, recordYoutubeRequest } from '#/server/cache'
import { captureResponse } from '#/server/canary-response'
import { db } from '#/server/db'
import { channelsTable, videoDetailsTable, videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { upsertVideos, type VideoInfo as LibraryVideoInfo } from '#/server/library'
import { guard, isYoutubeDegraded, type Upstream, UpstreamHttpError } from '#/server/upstream'
import { fillVideo, getVideoInfo, UnavailableVideoError } from '#/server/video'
import {
	isChannelId,
	isVideoId,
	parseLockup,
	parseViewCount,
	withTimeout,
	youtube,
	YOUTUBE_DEFAULT_TIMEOUT_MS,
} from '#/server/youtube'

import { youtubeFetch } from './youtube-proxy'

/** The player fetch behind `getVideoInfo`, which tests replace. */
type FetchVideo = NonNullable<Parameters<typeof getVideoInfo>[1]>['fetchFromYoutube']

export interface ChannelInfo<Id extends string | null = string> {
	id: Id
	/** YouTube @handle without the leading "@"; null when the channel has none. */
	handle: string | null
	displayName: string
	avatarUrl: string | null
}

export interface Upload {
	id: string
	channelId: string
	/**
	 * Used to create/refresh the channel stub row (`library.ts` `VideoInfo.channelTitle`).
	 * Undefined when the source doesn't have a non-empty title (e.g. an RSS entry with no
	 * `<author><name>`) — never an empty string, which would overwrite a known channel title.
	 */
	channelTitle?: string
	title: string
	type: VideoType
	/**
	 * Whether `type` is confirmed for this fetch. Lockups always are (badges/tab context encode it
	 * directly). An RSS entry is confirmed only when it's a short or the channel-streams cross-check
	 * matched this id — *not* just because the cross-check ran: the streams tab is a cached,
	 * first-page listing, so a video's absence from it is never proof it isn't a `vod`/`livestream`.
	 * See `uploadToVideoInfo` — unconfirmed types are omitted so this can't downgrade a known
	 * `vod`/`livestream` back to the RSS default of `video`.
	 */
	typeConfirmed: boolean
	membersOnly: boolean
	durationSeconds: number | null
	scheduledAt: number | null
	views: number
	/** Epoch ms of the RSS `<published>` date. Null for ongoing live streams and upcoming events. */
	uploadedAt: number | null
	/**
	 * Whether `uploadedAt` is an exact timestamp (RSS `<published>`) rather than parsed from
	 * relative text like "3 days ago" (channel-tab/streams-tab lockups). See `uploadToVideoInfo`.
	 */
	dateExact: boolean
	/** Epoch ms when an active live stream started; null for VODs and offline/upcoming streams. */
	startedAt?: number | null
	/** People watching a stream that is live now, as its streams-tab lockup rounds it; null without one. */
	liveViewers?: number | null
}

const MINUTE = 60_000

const HOUR = 60 * MINUTE

const DAY = 24 * HOUR

/** How far back a refresh looks for uploads the channel stopped listing: what the feeds show. */
const DELISTED_MAX_AGE = 30 * DAY

/** An upload the player still calls public is asked about again this long after the last answer. */
const DELISTED_RECHECK_MS = HOUR

/** YouTube's RSS feed holds a channel's latest 15 uploads. */
const RSS_FEED_SIZE = 15

/** Player requests one refresh may spend on uploads the channel stopped listing. */
const DELISTED_CHECKS_MAX = 5

// oxlint-disable-next-line typescript/promise-function-async
export function browse<T>(
	fn: () => Promise<T>,
	upstream: Upstream = 'innertube-browse',
): Promise<T> {
	return guard(
		upstream,
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(Promise.resolve().then(fn), YOUTUBE_DEFAULT_TIMEOUT_MS)
		},
		{ retry: true },
	)
}

/** Loads the channel page once and shares it between info, videos and streams lookups. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types, typescript/promise-function-async
export function getChannelPage(id: string) {
	invariant(isChannelId(id), () => `invalid channel id: ${id}`)

	// oxlint-disable-next-line typescript/promise-function-async
	return cached(`channel:page:${id}`, 15 * MINUTE, () => fetchChannelPage(id))
}

type ChannelPage = Awaited<ReturnType<typeof getChannelPage>>

type ChannelPageHeader = ChannelPage['header']

interface HeaderFields {
	bannerImages: { url: string; width: number }[] | undefined
	subscribersText: string | undefined
	videosText: string | undefined
}

/** The video icon at any size, such as `YTICON_OUTLINE_VIDEO_S24`. */
const VIDEO_ICON = /"YTICON_OUTLINE_VIDEO(?:_S\d+)?"/u

/** A zero-length attachment run, which marks a place in its text. */
const attachmentRun = arkType({ startIndex: 'number' })

/**
 * The counts from a part that marks them with icons instead of words, such as "1.23M196": a person
 * icon (which youtubei.js drops) leads the subscribers, and a video icon attached between the two
 * numbers leads the videos.
 */
function readIconCounts(texts: Misc.Text[]): Pick<HeaderFields, 'subscribersText' | 'videosText'> {
	for (const text of texts) {
		const index = (text.runs ?? [])
			.flatMap((run) => {
				if (!('attachment' in run) || !VIDEO_ICON.test(JSON.stringify(run.attachment))) {
					return []
				}

				const attachment = attachmentRun(run.attachment)

				return attachment instanceof arkType.errors ? [] : [attachment.startIndex]
			})
			.at(0)

		if (index !== undefined) {
			const value = text.toString()
			const subscribers = value.slice(0, index).trim()
			const videos = value.slice(index).trim()

			return {
				subscribersText: subscribers === '' ? undefined : subscribers,
				videosText: videos === '' ? undefined : videos,
			}
		}
	}

	return { subscribersText: undefined, videosText: undefined }
}

/** The "subscribers" / "videos" texts of a modern header, labelled with words or marked with icons. */
function readCounts(texts: Misc.Text[]): Pick<HeaderFields, 'subscribersText' | 'videosText'> {
	const parts = texts.map((text) => text.toString())
	// A count leads the label, so a handle such as `@studio-videos` doesn't match.
	const subscribersText = parts.find((text) => /\d\S*\s+subscribers?\b/iu.test(text))
	const videosText = parts.find((text) => /\d\S*\s+videos?\b/iu.test(text))

	return subscribersText === undefined && videosText === undefined
		? readIconCounts(texts)
		: { subscribersText, videosText }
}

/** Banner images and the "subscribers" / "videos" texts from either header variant. */
export function readHeader(header: ChannelPageHeader): HeaderFields {
	if (header?.is(YTNodes.PageHeader) === true) {
		const { content } = header

		const texts = (content?.metadata?.metadata_rows ?? [])
			.flatMap((row) => row.metadata_parts ?? [])
			.flatMap((part) => (part.text ? [part.text] : []))

		return { bannerImages: content?.banner?.image, ...readCounts(texts) }
	}

	if (header?.is(YTNodes.C4TabbedHeader) === true) {
		return {
			bannerImages: header.banner,
			subscribersText: header.subscribers?.toString(),
			videosText: header.videos_count?.toString(),
		}
	}

	return { bannerImages: undefined, subscribersText: undefined, videosText: undefined }
}

/** A header count such as "1.23M subscribers" as a number; null when the header has none. */
export function readCount(text: string | undefined): number | null {
	return text === undefined || text === '' ? null : parseViewCount(text)
}

/** The channel's approximate subscriber count from the cached channel page; null when hidden or unreadable. */
export async function getChannelSubscribers(id: string): Promise<number | null> {
	const page = await getChannelPage(id)
	const { subscribersText } = readHeader(page.header)

	return readCount(subscribersText)
}

/** Uncached page fetch shared by the app and parser canary. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types, typescript/promise-function-async
export function fetchChannelPage(id: string) {
	invariant(isChannelId(id), () => `invalid channel id: ${id}`)

	// oxlint-disable-next-line unicorn/no-await-expression-member
	return browse(async () => (await youtube()).getChannel(id))
}

/**
 * Upserts a channels row after a successful fetch. Only the given columns are touched — callers
 * that don't know a value (e.g. `hasStreams`) simply omit it. `deleted` is always cleared: a
 * successful fetch is proof the channel still exists, healing a wrongly `deleted` row.
 * Exported for unit testing.
 */
export function upsertChannelRow(
	row: {
		id: string
		/** Omit when the caller has no non-empty title for this call — keeps the existing one. */
		title?: string
		handle?: string | null
		avatarUrl?: string | null
		hasStreams?: boolean
		refreshedAt?: Date
	},
	database: Db = db,
): void {
	const set: Partial<typeof channelsTable.$inferInsert> = { deleted: false }

	if (row.title !== undefined) {
		set.title = row.title
	}

	if (row.handle !== undefined) {
		set.handle = row.handle
	}

	if (row.avatarUrl !== undefined) {
		set.avatarUrl = row.avatarUrl
	}

	if (row.hasStreams !== undefined) {
		set.hasStreams = row.hasStreams
	}

	if (row.refreshedAt !== undefined) {
		set.refreshedAt = row.refreshedAt
	}

	database
		.insert(channelsTable)
		// `channels.title` is NOT NULL: a brand-new row with no known title falls back to the id.
		.values({ ...row, title: row.title ?? row.id, deleted: false })
		.onConflictDoUpdate({ target: channelsTable.id, set })
		.run()
}

/** @handle (without "@") from a channel page's metadata, shared by getChannelInfo/getChannelStreams. */
export function handleFromMetadata(metadata: { vanity_channel_url?: string }): string | null {
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const rawHandle = metadata.vanity_channel_url?.match(/\/@([^/?#]+)/)?.[1]

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	return rawHandle ? decodeURIComponent(rawHandle) : null
}

// oxlint-disable-next-line typescript/promise-function-async
export function getChannelInfo(id: string): Promise<ChannelInfo> {
	return cached(`channel:info:${id}`, 24 * HOUR, async () => {
		const { metadata } = await getChannelPage(id)
		const handle = handleFromMetadata(metadata)

		const info = {
			id,
			handle,
			displayName: metadata.title ?? handle ?? id,
			avatarUrl: metadata.avatar?.[0]?.url ?? null,
		}

		upsertChannelRow({
			id,
			// Omit (not the handle-or-id fallback, not null) when metadata lacks it, so a transient
			// miss can't overwrite an already-known title or avatar.
			title: metadata.title ?? undefined,
			handle: info.handle,
			avatarUrl: metadata.avatar?.[0]?.url ?? undefined,
		})

		return info
	})
}

/**
 * Reads `channels` for `ids` and fetches only rows that are missing, never refreshed (a stub, be
 * it title-only or already synced for uploads but not info — `refreshedAt` doubles as the "have we
 * synced this channel recently" signal, set by `getChannelUploads`/`getChannelStreams`), or last
 * refreshed more than 24h ago. A `deleted` row is never refetched (refetching it just fails again,
 * forever, since `getChannelInfo` throws for a gone channel — `cached` evicts that rejection and
 * the next render tries again). A failed fetch falls back to the existing row instead of leaving
 * the id out of the result. `fetchInfo` and `db` are injectable for testing without touching the
 * network or the real DB. `fetch: false` reads only what's stored, stale or not.
 */
export async function getChannelsInfo(
	ids: readonly string[],
	opts?: { db?: Db; fetchInfo?: (id: string) => Promise<ChannelInfo>; fetch?: boolean },
): Promise<Map<string, ChannelInfo>> {
	const database = opts?.db ?? db
	const fetchInfo = opts?.fetchInfo ?? getChannelInfo
	const uniqueIds = [...new Set(ids)]

	if (uniqueIds.length === 0) {
		return new Map()
	}

	const rows = await database
		.select({
			id: channelsTable.id,
			title: channelsTable.title,
			handle: channelsTable.handle,
			avatarUrl: channelsTable.avatarUrl,
			refreshedAt: channelsTable.refreshedAt,
			deleted: channelsTable.deleted,
		})
		.from(channelsTable)
		.where(inArray(channelsTable.id, uniqueIds))

	const rowMap = new Map(rows.map((row) => [row.id, row]))

	const cutoff = Date.now() - 24 * HOUR

	const staleIds = new Set(
		uniqueIds.filter((id) => {
			if (opts?.fetch === false || isYoutubeDegraded()) {
				return false
			}

			const row = rowMap.get(id)

			if (!row) {
				return true
			}

			if (row.deleted) {
				return false
			}

			// Never refreshed at all (a stub, missing avatarUrl or not) is always stale; a row
			// that has been refreshed keeps its normal 24h cutoff even if avatarUrl is still null
			// (getChannelInfo simply hasn't run for it yet — see getChannelStreams above).
			return !row.refreshedAt || row.refreshedAt.getTime() < cutoff
		}),
	)

	const fetched =
		staleIds.size > 0
			? await mapLimit([...staleIds], 8, async (id): Promise<ChannelInfo | null> => {
					try {
						return await fetchInfo(id)
					} catch {
						const row = rowMap.get(id)

						return row
							? { id: row.id, handle: row.handle, displayName: row.title, avatarUrl: row.avatarUrl }
							: null
					}
				})
			: []

	const result = new Map<string, ChannelInfo>()

	for (const id of uniqueIds) {
		const row = rowMap.get(id)

		if (!staleIds.has(id) && row) {
			result.set(id, {
				id: row.id,
				handle: row.handle,
				displayName: row.title,
				avatarUrl: row.avatarUrl,
			})
		}
	}

	for (const info of fetched) {
		if (info) {
			result.set(info.id, info)
		}
	}

	return result
}

/** Maps an Upload to `library.ts`'s source-neutral VideoInfo. Exported for unit testing. */
export function uploadToVideoInfo(upload: Upload): LibraryVideoInfo {
	return {
		id: upload.id,
		title: upload.title,
		channelId: upload.channelId,
		channelTitle: upload.channelTitle,
		type: upload.typeConfirmed ? upload.type : undefined,
		duration: upload.durationSeconds,
		views: upload.views,
		// Store even an approximate date (`dateExact: false`) — library.ts only lets it fill an
		// empty column, so it can't clobber a known date, and it keeps the video from falling out
		// of `since`-filtered feeds forever (it was never written at all before this fix).
		publishedAt: upload.uploadedAt === null ? undefined : new Date(upload.uploadedAt),
		dateExact: upload.dateExact,
		scheduledAt: upload.scheduledAt === null ? null : new Date(upload.scheduledAt),
		startedAt:
			upload.startedAt === undefined || upload.startedAt === null
				? upload.startedAt
				: new Date(upload.startedAt),
		membersOnly: upload.membersOnly,
		// A channel lists only its public videos, so this heals one that was unlisted for a while.
		unlisted: false,
	}
}

/**
 * Unpacks the streams-tab result. `channelError` set means the streams tab said the channel is
 * gone; `streams` stays [] either way (a rejection can't say whether a video is a vod/livestream).
 */
interface StreamsResult {
	streams: Upload[]
	channelError: Error | null
}

function readStreams(id: string, settled: PromiseSettledResult<Upload[] | null>): StreamsResult {
	if (settled.status === 'fulfilled') {
		return { streams: settled.value ?? [], channelError: null }
	}

	if (settled.reason instanceof Utils.ChannelError) {
		return { streams: [], channelError: settled.reason }
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	invariant.warn(`[channel] streams ${id} unavailable:`, (settled.reason as Error).message)

	return { streams: [], channelError: null }
}

/**
 * The error to throw when RSS and the videos tab both gave nothing: a `ChannelError` (from the tab,
 * else the streams tab) wins so the job can count it toward `deleted`; otherwise the tab's error.
 */
function refreshFailure(
	id: string,
	tabSettled: PromiseSettledResult<Upload[]>,
	streamsChannelError: Error | null,
): Error {
	if (tabSettled.status === 'rejected' && tabSettled.reason instanceof Utils.ChannelError) {
		return tabSettled.reason
	}

	if (streamsChannelError) {
		return streamsChannelError
	}

	if (tabSettled.status === 'rejected' && tabSettled.reason instanceof Error) {
		return tabSettled.reason
	}

	return new Error(`refresh ${id} failed`)
}

/**
 * Refreshes one channel: RSS (1 request, exact dates) and the InnerTube videos tab (first page)
 * are fetched on every pass, plus the streams tab when `streams` is true — the DATA-2 job passes
 * `hasStreams !== false` from the DB, so a channel known never to stream skips that request;
 * `getChannelUploads` (an unseen channel, `hasStreams` still unknown) always passes true. Like
 * Invidious's `fetch_channel`, the tab matters because YouTube's RSS feed can lag a new upload by
 * 15-30+ minutes. Upserts `videos` and bumps `channels.refreshedAt` on success.
 *
 * The three fetches run concurrently (`Promise.allSettled`, not `Promise.all` — one rejection must
 * never discard data another already resolved), and `mergeVideosTab` combines them. The refresh
 * fails only when both RSS and the videos tab fail. A `Utils.ChannelError` from the tab or the
 * streams tab only means anything when RSS *also* failed this attempt: RSS having just succeeded is
 * proof the channel exists, so a lone `ChannelError` (a page-load glitch, region block, etc.) is
 * logged and otherwise ignored. When RSS failed too, it's rethrown uncaught here so
 * `jobs/refresh-channels.ts` can count it toward `deleted = true`. Plain network errors (timeouts,
 * 5xx) say nothing about whether the channel still exists; with RSS down they're rethrown for the
 * job's backoff, otherwise they're logged.
 *
 * An RSS upload that neither tab lists gets its type from the player (`confirmUnlistedTypes`);
 * `fetchFromYoutube` replaces the player fetch in tests. A stored upload that dropped out of the
 * listing is checked too (`checkDelistedUploads`).
 */
export async function refreshChannel(
	id: string,
	opts: {
		streams: boolean
		page?: Promise<ChannelPage>
		db?: Db
		fetchFromYoutube?: FetchVideo
	},
): Promise<Upload[]> {
	/*
	 * Reject a malformed id before any request: the tab fetch would throw on it anyway, after RSS
	 * had already hit YouTube for nothing.
	 */
	invariant(isChannelId(id), () => `invalid channel id: ${id}`)

	const database = opts.db ?? db
	const page = opts.page ?? fetchChannelPage(id)

	const [rssSettled, tabSettled, streamsSettled] = await Promise.allSettled([
		fetchRss(id),
		getChannelVideos(id, database, page),
		opts.streams ? getChannelStreams(id, database, page) : Promise.resolve<Upload[] | null>(null),
	])

	const rss = rssSettled.status === 'fulfilled' ? rssSettled.value : null
	const tab = tabSettled.status === 'fulfilled' ? tabSettled.value : null

	if (rssSettled.status === 'rejected') {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		invariant.warn(`[channel] rss ${id} unavailable:`, (rssSettled.reason as Error).message)
	}

	if (tabSettled.status === 'rejected') {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		invariant.warn(`[channel] videos tab ${id} unavailable:`, (tabSettled.reason as Error).message)
	}

	const { streams, channelError: streamsChannelError } = readStreams(id, streamsSettled)
	const streamMap = new Map(streams.map((s) => [s.id, s]))
	// A streams-tab entry knows more about a video's type than the same video from the videos tab.
	const tabUploads = tab?.map((upload) => streamMap.get(upload.id) ?? upload)
	let uploads: Upload[]

	if (rss) {
		const typed = mergeStreamsTypes(rss, streamMap)
		uploads = tabUploads ? mergeVideosTab(typed, tabUploads) : typed
	} else if (tabUploads) {
		uploads = tabUploads
	} else {
		throw refreshFailure(id, tabSettled, streamsChannelError)
	}

	const known = new Set(uploads.map((upload) => upload.id))
	const merged = [...uploads, ...streams.filter((upload) => !known.has(upload.id))]

	if (merged.length > 0) {
		upsertVideos(
			merged.map((u) => uploadToVideoInfo(u)),
			database,
		)
	}

	if (rss && tab) {
		const listed = new Set([...tab.map((upload) => upload.id), ...streamMap.keys()])
		await confirmUnlistedTypes(uploads, listed, database, opts.fetchFromYoutube)
		await checkDelistedUploads(id, { rss, listed: merged }, database, opts.fetchFromYoutube)
	}

	// The first non-empty title in this fetch, if any; omitted otherwise so a fetch that found
	// no usable title (e.g. 0 RSS entries, all missing an author name) keeps the known title.
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const channelTitle = merged.find((upload) => upload.channelTitle)?.channelTitle
	upsertChannelRow(
		{
			id,
			// oxlint-disable-next-line anti-slop/no-conditional-empty-object-spread
			...(channelTitle === undefined ? {} : { title: channelTitle }),
			refreshedAt: new Date(),
		},
		database,
	)

	return merged
}

/**
 * A streamer's next broadcast enters RSS as soon as YouTube creates it, often the moment the last
 * stream ends and under that stream's title, but no channel tab lists it until it goes live. RSS
 * can't type it, so it would be stored as a plain video and show in Latest and Home as a 0-view
 * copy of the stream that just ended. The player knows it is an upcoming stream: this asks it about
 * every unconfirmed RSS upload missing from both tabs that is still stored as a video, and
 * `getVideoInfo` stores the answer. It answers a row the player called a video in the last 6 hours
 * from the DB, so a real video missing from the tabs costs at most one request per 6 hours.
 */
// oxlint-disable-next-line eslint/max-params
async function confirmUnlistedTypes(
	uploads: Upload[],
	listed: Set<string>,
	database: Db,
	fetchFromYoutube?: FetchVideo,
): Promise<void> {
	const unlisted = uploads.flatMap((upload) =>
		upload.typeConfirmed || listed.has(upload.id) ? [] : [upload.id],
	)

	if (unlisted.length === 0) {
		return
	}

	const rows = await database
		.select({ id: videosTable.id })
		.from(videosTable)
		.where(and(inArray(videosTable.id, unlisted), eq(videosTable.type, 'video')))

	await mapLimit(rows, 4, async ({ id }) => {
		try {
			await getVideoInfo(id, { db: database, fetchFromYoutube })
		} catch (error) {
			invariant.warn(`[channel] type check ${id} failed:`, error)
		}
	})
}

/**
 * A channel that uploads a video again usually unlists or deletes the first copy. That copy was
 * stored while it was public and nothing lists it afterwards, so the feeds would show the video
 * twice. This asks the player about stored uploads that no listing has any more though the RSS feed
 * reaches back far enough to hold them, and `fillVideo` stores whether each is unlisted or gone. It skips the cached
 * `getVideoInfo`, whose answer may date from when the copy was still public.
 *
 * A live stream that ends and is unlisted, deleted or made members-only at once is never listed as a
 * past stream, so it would stay stored as live. It is asked about too, however old it is.
 *
 * An upload marked gone that is listed again, such as one that was private for a while, is asked
 * about too: a listing can lag behind a deletion, so only the player clears `unavailable`.
 */
// oxlint-disable-next-line eslint/max-params
async function checkDelistedUploads(
	channelId: string,
	{ rss, listed }: { rss: Upload[]; listed: Upload[] },
	database: Db,
	fetchFromYoutube?: FetchVideo,
): Promise<void> {
	const now = Date.now()
	const oldestListed = Math.min(...rss.map(({ uploadedAt }) => uploadedAt ?? now))
	/* A feed that isn't full holds every upload, so its oldest entry is no limit. */
	const listedSince = rss.length < RSS_FEED_SIZE ? 0 : oldestListed
	const since = new Date(Math.max(listedSince, now - DELISTED_MAX_AGE))
	const listedIds = listed.map((upload) => upload.id)
	const { fetchedAt } = videoDetailsTable
	const dueForCheck = or(isNull(fetchedAt), lt(fetchedAt, new Date(now - DELISTED_RECHECK_MS)))

	const upload = and(
		gt(videosTable.publishedAt, since),
		inArray(videosTable.type, ['video', 'vod', 'short']),
		eq(videosTable.unlisted, false),
		eq(videosTable.membersOnly, false),
	)

	/* Of any age: a stream that ended unseen stays stored as live until the player is asked. */
	const live = and(eq(videosTable.type, 'livestream'), isNull(videosTable.scheduledAt))

	const delisted = and(
		or(upload, live),
		eq(videosTable.unavailable, false),
		notInArray(videosTable.id, listedIds),
		dueForCheck,
	)

	const listedAgain = and(eq(videosTable.unavailable, true), inArray(videosTable.id, listedIds))

	const rows = await database
		.select({ id: videosTable.id })
		.from(videosTable)
		.leftJoin(videoDetailsTable, eq(videoDetailsTable.videoId, videosTable.id))
		.where(and(eq(videosTable.channelId, channelId), or(delisted, listedAgain)))
		/* Never asked first (SQLite sorts null lowest), so rows due again can't crowd the rest out. */
		.orderBy(asc(fetchedAt), desc(videosTable.publishedAt))
		.limit(DELISTED_CHECKS_MAX)

	await mapLimit(rows, 4, async ({ id }) => {
		try {
			await fillVideo(id, { db: database, fetch: fetchFromYoutube })
		} catch (error) {
			/* Gone is an answer, which `fillVideo` has stored. */
			if (!(error instanceof UnavailableVideoError)) {
				invariant.warn(`[channel] delisted check ${id} failed:`, error)
			}
		}
	})
}

/**
 * Latest uploads (videos + past live streams) for a channel that's never been refreshed before
 * (`hasStreams` still unknown, so the streams tab is always worth checking). Render-path callers
 * only: the DATA-2 job calls `refreshChannel` directly with a DB-informed `streams` flag.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function getChannelUploads(id: string): Promise<Upload[]> {
	// oxlint-disable-next-line typescript/promise-function-async
	return cached(`channel:uploads:${id}`, 15 * MINUTE, () =>
		refreshChannel(id, { streams: true, page: getChannelPage(id) }),
	)
}

/** Persist metadata whenever a streams or videos fetch loads the channel page. */
async function loadChannelMetadata(
	id: string,
	database: Db,
	pagePromise: Promise<ChannelPage>,
): Promise<ChannelPage> {
	const page = await pagePromise
	// Omit title/handle when the page doesn't have them (unknown), rather than writing the id as a
	// fake title or clearing a known handle to null.
	const { title } = page.metadata
	const handle = handleFromMetadata(page.metadata)
	upsertChannelRow(
		{
			id,
			title,
			handle: handle ?? undefined,
			avatarUrl: page.metadata.avatar?.[0]?.url ?? undefined,
			hasStreams: page.has_live_streams,
		},
		database,
	)

	return page
}

/**
 * Streams-tab uploads are uncached so live confirmation can see streams that have ended.
 * The refresh job's cadence already limits background calls.
 */
export async function getChannelStreams(
	id: string,
	database: Db = db,
	pagePromise: Promise<ChannelPage> = getChannelPage(id),
): Promise<Upload[]> {
	const page = await loadChannelMetadata(id, database, pagePromise)
	const { title } = page.metadata

	if (!page.has_live_streams) {
		return []
	}

	// oxlint-disable-next-line typescript/promise-function-async, unicorn/no-await-expression-member
	const uploads = toUploads(id, title ?? id, (await browse(() => page.getLiveStreams())).videos, {
		fromStreamsTab: true,
	})

	// Enrich active live items (no start time in the lockup — YouTube omits secondary metadata
	// for currently-live streams). Goes through the existing video-info cache; adds no requests
	// when the cache is warm. Non-live and scheduled items are left as-is.
	return Promise.all(
		uploads.map(async (upload) => {
			if (upload.type !== 'livestream' || upload.scheduledAt !== null) {
				return upload
			}

			try {
				const info = await getVideoInfo(upload.id, { db: database })

				if (!info.isLive) {
					return upload
				}

				// `upload` was just built by `toUploads`, so updating it in place is safe.
				return Object.assign(upload, {
					views: info.views || upload.views,
					startedAt: info.startedAt,
				})
			} catch {
				return upload
			}
		}),
	)
}

async function getChannelVideos(
	id: string,
	database: Db,
	pagePromise: Promise<ChannelPage>,
): Promise<Upload[]> {
	const page = await loadChannelMetadata(id, database, pagePromise)

	if (!page.has_videos) {
		return []
	}

	// oxlint-disable-next-line typescript/promise-function-async, unicorn/no-await-expression-member
	return toUploads(id, page.metadata.title ?? id, (await browse(() => page.getVideos())).videos)
}

// oxlint-disable-next-line eslint/max-params
function toUploads(
	channelId: string,
	channelTitle: string,
	nodes: readonly Helpers.YTNode[],
	opts?: { fromStreamsTab?: boolean },
): Upload[] {
	return nodes.flatMap((node) => {
		const video = parseLockup(node, opts)

		if (!video) {
			return []
		}

		return [
			{
				id: video.id,
				channelId,
				channelTitle,
				title: video.title,
				type: video.type,
				// Lockups encode type directly from badges/tab context — always confirmed.
				typeConfirmed: true,
				membersOnly: video.membersOnly,
				durationSeconds: video.durationSeconds,
				scheduledAt: video.scheduledAt,
				views: video.views,
				uploadedAt: video.uploadedAt,
				// Relative "N days ago" text, not an exact timestamp.
				dateExact: false,
				liveViewers: video.liveViewers,
			},
		]
	})
}

/**
 * Applies streams-tab data to RSS uploads: a streams-tab match overrides the RSS `video` type and
 * carries over `scheduledAt`/`durationSeconds`/`membersOnly` (RSS has none of these), but RSS
 * `short` is always preserved. A miss leaves the type unconfirmed even when the streams-tab fetch
 * itself succeeded: the streams tab is a cached, first-page listing, so a video's absence from it
 * is not proof it isn't a `vod`/`livestream` — only a match confirms the type. `uploadToVideoInfo`
 * then omits an unconfirmed type rather than risk downgrading a known `vod`/`livestream` back to
 * the RSS default of `video`. Exported for unit testing.
 */
export function mergeStreamsTypes(rss: Upload[], streamMap: Map<string, Upload>): Upload[] {
	return rss.map((upload) => {
		if (upload.type === 'short') {
			return upload
		}

		const overridden = streamMap.get(upload.id)

		if (overridden === undefined) {
			return { ...upload, typeConfirmed: false }
		}

		return {
			...upload,
			type: overridden.type,
			typeConfirmed: true,
			scheduledAt: overridden.scheduledAt,
			durationSeconds: overridden.durationSeconds,
			membersOnly: overridden.membersOnly,
		}
	})
}

/**
 * Combines RSS uploads (exact dates, no duration) with videos-tab uploads (fresh, but dates are
 * "x minutes ago" estimates). Union by video id: a video only on the tab — RSS hasn't caught up
 * yet — is added with its estimated date (`dateExact: false`, which `upsertVideos` stores only into
 * an empty column, so RSS's exact date overwrites it later and it never overwrites an exact one).
 * For a video in both, RSS keeps its date, title and views; the tab fills in what RSS lacks
 * (duration, `membersOnly`, `scheduledAt`). A livestream or vod type on the tab replaces and
 * confirms an unconfirmed RSS type; a plain `video` there isn't proof, since the "Streamed" hint
 * the tab uses for vods is fragile. A type the streams tab already confirmed, and RSS shorts, win.
 * Exported for unit testing.
 */
export function mergeVideosTab(rss: Upload[], tab: Upload[]): Upload[] {
	const tabMap = new Map(tab.map((upload) => [upload.id, upload]))
	const known = new Set(rss.map((upload) => upload.id))

	const merged = rss.map((upload) => {
		const fromTab = tabMap.get(upload.id)

		if (fromTab === undefined || upload.type === 'short') {
			return upload
		}

		const adoptType = !upload.typeConfirmed && fromTab.type !== 'video'

		return {
			...upload,
			type: adoptType ? fromTab.type : upload.type,
			typeConfirmed: adoptType || upload.typeConfirmed,
			durationSeconds: upload.durationSeconds ?? fromTab.durationSeconds,
			membersOnly: upload.membersOnly || fromTab.membersOnly,
			scheduledAt: upload.scheduledAt ?? fromTab.scheduledAt,
			views: upload.views || fromTab.views,
		}
	})

	return [...merged, ...tab.filter((upload) => !known.has(upload.id))]
}

// --- RSS ---------------------------------------------------------------------------------------

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' })

/** Prefixes of the playlists YouTube keeps for each kind of upload; the rest of the id is the channel's. */
const UPLOAD_PLAYLISTS = { videos: 'UULF', shorts: 'UUSH', streams: 'UULV' } as const

export type UploadKind = keyof typeof UPLOAD_PLAYLISTS

/** The channel's 15 newest uploads, or the 15 newest of one `kind`. */
export async function fetchRss(id: string, kind?: UploadKind): Promise<Upload[]> {
	const source =
		kind === undefined
			? `channel_id=${id}`
			: `playlist_id=${UPLOAD_PLAYLISTS[kind]}${id.slice('UC'.length)}`

	return guard(
		kind === undefined ? 'rss' : 'rss-uploads',
		async () => {
			recordYoutubeRequest()

			const response = await youtubeFetch(`https://www.youtube.com/feeds/videos.xml?${source}`, {
				credentials: 'omit',
				referrerPolicy: 'no-referrer',
				redirect: 'error',
				signal: AbortSignal.timeout(5000),
			})

			await captureResponse(response)

			if (!response.ok) {
				throw new UpstreamHttpError(response.status)
			}

			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			const feed = xml.parse(await response.text())?.feed
			// oxlint-disable-next-line typescript/no-unsafe-member-access
			const entries = [feed?.entry ?? []].flat()

			return entries.flatMap((entry) => {
				const upload = parseRssEntry(entry, id)

				return upload ? [upload] : []
			})
		},
		{ retry: true },
	)
}

/**
 * Parses a single RSS `<entry>` object (as produced by fast-xml-parser) into an Upload.
 * Returns null if the entry lacks a valid video id or published date.
 * Exported for unit testing.
 */
// oxlint-disable-next-line typescript/no-explicit-any, eslint/complexity, typescript/explicit-module-boundary-types
export function parseRssEntry(entry: any, channelId: string): Upload | null {
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	const videoId = `${entry?.['yt:videoId'] ?? ''}`
	// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-member-access
	const uploadedAt = Date.parse(entry?.published ?? '')

	if (!isVideoId(videoId) || Number.isNaN(uploadedAt)) {
		return null
	}

	// Shorts appear in the same feed; they only differ by the /shorts/ path in the link href.
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const href: string = entry?.link?.['@href'] ?? ''
	const type: VideoType = href.includes('/shorts/') ? 'short' : 'video'
	// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/strict-boolean-expressions
	const authorName = entry?.author?.name ? `${entry.author.name}` : undefined

	return {
		id: videoId,
		channelId,
		// Undefined (not ''): an empty string would overwrite a known channel title.
		channelTitle: authorName,
		// oxlint-disable-next-line typescript/no-unsafe-member-access
		title: `${entry?.title ?? ''}`,
		type,
		// A short is confirmed by the /shorts/ link; a plain 'video' is only a default RSS doesn't
		// otherwise classify — mergeStreamsTypes resolves the rest against the streams-tab cross-check.
		typeConfirmed: type === 'short',
		membersOnly: false,
		durationSeconds: null,
		scheduledAt: null,
		// RSS <published> is an exact timestamp.
		dateExact: true,
		views: Number(
			// oxlint-disable-next-line typescript/no-unsafe-member-access
			entry?.['media:group']?.['media:community']?.['media:statistics']?.['@views'] ?? 0,
		),
		uploadedAt,
	}
}

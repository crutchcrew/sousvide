// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import {
	and,
	desc,
	eq,
	exists,
	gte,
	inArray,
	isNull,
	lt,
	lte,
	notExists,
	or,
	sql,
	type SQL,
} from 'drizzle-orm'

import { UNGROUPED, type SubscriptionsTab } from '#/features/feed/tabs'
import type { ImportProgress } from '#/lib/imports'
import type { VideoCardData } from '#/lib/video-card'
import { WATCHED_RATIO } from '#/lib/watch-progress'
import { aislistChannelIds } from '#/server/aislist'
import { cached, mapLimit, mapLimitSettled, primeCached } from '#/server/cache'
import {
	getChannelStreams,
	getChannelUploads,
	uploadToVideoInfo,
	upsertChannelRow,
	type Upload,
} from '#/server/channel'
import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import { db as defaultDb } from '#/server/db'
import { inIds } from '#/server/db/in-ids'
import {
	feedFeedbackTable,
	feedRecommendationPoolsTable,
	feedRecommendationsTable,
	hiddenChannelsTable,
	hiddenVideosTable,
	type FeedSource,
} from '#/server/db/schema/feed'
import {
	playlistVideosTable,
	subscriptionGroupChannelsTable,
	subscriptionsTable,
	systemPlaylistId,
} from '#/server/db/schema/library'
import { channelsTable, VIDEO_TYPES, videosTable, type VideoType } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { hiddenIds } from '#/server/hidden'
import { getHistoryProgress, upsertVideos, watchedIds, type VideoInfo } from '#/server/library'
import {
	CircuitOpenError,
	circuitStates,
	isBrowseDegraded,
	isYoutubeDegraded,
} from '#/server/upstream'
import { getSubscriptions, type User } from '#/server/user'
import { getRelatedVideos, type RelatedVideo } from '#/server/video'
import { fromDbRow, fromLockupVideo } from '#/server/video-card'

import { recommendationShare, skippedChannels, sourceCtr } from './metrics'
import { loadRatingSignals, SEED_CANDIDATES, type RatingSignals } from './rating-signals'
import { recentlyShown } from './recently-shown'

const DAY = 86_400_000

const SUBSCRIPTION_MAX_AGE = 30 * DAY

const SEED_MAX_AGE = 14 * DAY

const SEEDS_PER_CHANNEL = 2

/* Most subscription videos `pickSeeds` returns for a build to draw its seeds from. */
const SUBSCRIPTION_SEED_CANDIDATES = 40

/*
 * Most related-video lookups per build, across liked, watched and subscription seeds. 8 liked + 5
 * watched seeds still leave room for the subscription picks that keep the pool varied.
 */
const RELATED_LOOKUPS_MAX = 18

/*
 * Liked and watched seeds per build. The newest of each always seed, so the pool follows what the
 * user does now; the rest are drawn again on every build from the newest `SEED_CANDIDATES`. Taking
 * only the newest made every rebuild look up the same seeds and publish the same pool.
 */
const LIKED_SEEDS = { total: 8, kept: 4 }

const WATCHED_SEEDS = { total: 5, kept: 2 }

/*
 * Subscription seeds per build, in the places likes and watches leave. At most five are drawn, so a
 * user without either, whose seeds are all subscriptions, doesn't look up 15 new videos every hour.
 */
const SUBSCRIPTION_SEEDS = { total: 15, drawn: 5 }

/** The least an old like or watch weighs, or what it finds would never outscore the newest seeds'. */
const SEED_WEIGHT_MIN = 0.25

const RECOMMENDATION_MAX_AGE = 60 * DAY

const RECOMMENDATION_POOL_SIZE = 200

/*
 * How long a pool stays in use after a rebuild in which every related lookup failed, or which an
 * open circuit cut short, before the next request tries again. Short against the hour a built pool
 * lasts, so the feed recovers soon after a brief outage, yet past the innertube circuit's one-minute
 * cooldown, so the retry doesn't land while the circuit that a real outage opens is still open. A
 * rebuild costs up to RELATED_LOOKUPS_MAX lookups per user, so retrying on every request would add
 * to the outage.
 */
const RECOMMENDATION_RETRY_MS = 5 * 60_000

const RECENCY_HALF_LIFE = 3 * DAY

/* The feed grid shows 2, 3 or 4 columns, so a whole number of rows needs a multiple of lcm(2, 3, 4). */
const FEED_ROW_MULTIPLE = 12

/** Items in the home feed: five whole rows. */
const FEED_SIZE = 5 * FEED_ROW_MULTIPLE

const subscriptionPools = new Map<
	string,
	{ expiresAt: number; signature: string; videos: VideoCardData[]; medians: Map<string, number> }
>()

interface RecommendationPool {
	expiresAt: number
	signature: string
	videos: Candidate[]
}

const recommendationPools = new Map<string, RecommendationPool>()

const recommendationBuilds = new Map<string, Promise<void>>()

/*
 * Bumped by every invalidation. A build started under an older generation is stale: it is
 * discarded when it finishes, and its key differs, so the next request doesn't wait on it.
 */
const poolGenerations = new Map<string, number>()

function poolGeneration(userId: string): number {
	return poolGenerations.get(userId) ?? 0
}

const currentSubscriptionSignatures = new Map<string, string>()

interface Candidate {
	video: VideoCardData
	score: number
}

/** One source's candidates in the order the feed uses them: `resting` only once `fresh` runs out. */
interface FeedQueues {
	fresh: VideoCardData[]
	resting: VideoCardData[]
}

/** A home-feed item tagged with its source (subscription or recommendation). */
export interface FeedItem {
	video: VideoCardData
	source: FeedSource
}

/**
 * Predicate: a video is eligible for the subscriptions page (no shorts, live or upcoming).
 * Exported for testing.
 */
export function isSubscriptionsEligible(video: { type: VideoType }): boolean {
	return video.type === 'video'
}

/**
 * Predicate: a video is eligible for the home feed and recommendation seeds
 * (videos and VODs, but not shorts, live or upcoming).
 * Exported for testing.
 */
export function isFeedEligible(video: { type: VideoType }): boolean {
	return video.type === 'video' || video.type === 'vod'
}

/**
 * Whether the user's "Show in recommendations" settings allow a home-feed video of this kind, from
 * either half: subscriptions or recommendations. Videos always pass; shorts never do. `vod` is a
 * finished live stream, `livestream` a live one and `station` a 24/7 stream (the lockup's STATION
 * badge, see `VideoType`).
 */
export function isRecommendable(
	video: { type: VideoType },
	preferences: Pick<User['preferences'], 'recommendVods' | 'recommendLive' | 'recommendStations'>,
): boolean {
	if (video.type === 'video') {
		return true
	}

	if (video.type === 'vod') {
		return preferences.recommendVods
	}

	if (video.type === 'livestream') {
		return preferences.recommendLive
	}

	return video.type === 'station' && preferences.recommendStations
}

/* The shared pool holds every kind; each request filters it by its user's settings. */
const ALL_KINDS = { recommendVods: true, recommendLive: true, recommendStations: true }

const SUBSCRIPTIONS_PAGE_SIZE = 60

/*
 * How far back each try at a page of subscription videos reads, in days, before the whole range the
 * caller asked for. Lists are newest first, so a page that fills from the last two days is the same
 * page the whole range gives, without reading and sorting a month of every channel's uploads.
 */
const SCAN_WINDOWS = [2, 8]

/** Candidate pool size for the home feed's subscription half — read-only, DB-backed. */
const FEED_CANDIDATE_LIMIT = 500

/** The `videos.type` values eligible for the subscriptions page — derived from
 * `isSubscriptionsEligible` so the DB query and the in-memory predicate can't drift apart. */
const SUBSCRIPTION_TYPES = VIDEO_TYPES.filter((videoType) =>
	isSubscriptionsEligible({ type: videoType }),
)

/** The `videos.type` values eligible for the home feed and recommendation seeds — derived from
 * `isFeedEligible` so the DB query and the in-memory predicate can't drift apart. */
const FEED_TYPES = VIDEO_TYPES.filter((videoType) => isFeedEligible({ type: videoType }))

/*
 * `sourceCtr` and `skippedChannels` are ranking signals over 30 days of impressions, so a 10 minute
 * old answer ranks the same. Caching them keeps two aggregates over `feed_events` off every render.
 */
const SIGNAL_TTL_MS = 10 * 60_000

/*
 * Related videos with the AiSList channels kept in: `fetchFeedFull` leaves them out of the user's
 * recommendations itself, per `hideAiChannels`, so a pool built for an opted-out user still has them.
 */
function fetchRelatedForFeed(db: Db): (videoId: string) => Promise<RelatedVideo[]> {
	// oxlint-disable-next-line typescript/promise-function-async -- Forwards the promise unchanged.
	return (videoId) => getRelatedVideos(videoId, db, { hideAiChannels: false })
}

/**
 * Home feed for the current user: popular recent uploads from subscriptions mixed with
 * recommendations related to the most popular of them. Pools are cached; every call samples a fresh
 * random selection from them, starting with what recent loads didn't show (`recentlyShown`).
 *
 * Returns tagged `FeedItem[]` so callers can record impressions with source info.
 * `fetchFeed` is a backward-compatible wrapper returning only `VideoCardData[]`.
 *
 * `db` is injectable for testing without touching the network.
 */
// oxlint-disable-next-line eslint/complexity, eslint/max-lines-per-function, eslint/max-statements
export async function fetchFeedFull(
	user: User,
	db: Db = defaultDb,
	fetchRelated: (videoId: string) => Promise<RelatedVideo[]> = fetchRelatedForFeed(db),
): Promise<FeedItem[]> {
	const subscriptions = [...new Set(await getSubscriptions(user, db))].toSorted()

	if (subscriptions.length === 0) {
		return []
	}

	const key = user.id
	const signature = subscriptions.join(',')
	currentSubscriptionSignatures.set(key, signature)
	let candidates = subscriptionPools.get(key)

	if (!candidates || candidates.signature !== signature || candidates.expiresAt <= Date.now()) {
		if (candidates?.signature !== signature) {
			recommendationPools.delete(key)
		}

		const { videos } = await listSubscriptionVideos(
			user,
			{
				types: FEED_TYPES,
				since: new Date(Date.now() - SUBSCRIPTION_MAX_AGE),
				limit: FEED_CANDIDATE_LIMIT,
				candidatePool: true,
				hidden: 'ignore',
			},
			db,
		)

		const eligible = videos

		const medians = await channelMedianViews(
			[...new Set(eligible.map((video) => video.channel.id).filter(Boolean))],
			db,
		)

		candidates = { videos: eligible, medians, signature, expiresAt: Date.now() + 30 * 60_000 }
		subscriptionPools.set(key, candidates)
	}

	let scored = candidates.videos.map<Candidate>((video) => ({
		video,
		score: relativeScore(video, candidates.medians.get(video.channel.id ?? '') ?? 1),
	}))

	// The one history read per request: the candidates and the cached recommendation pool together.
	let pooled = recommendationPools.get(key)

	if (pooled?.signature !== signature) {
		pooled = await loadStoredRecommendationPool(key, signature, db)

		if (pooled) {
			recommendationPools.set(key, pooled)
		}
	}

	const history = await getHistoryProgress(
		user,
		[...candidates.videos, ...(pooled?.videos.map(({ video }) => video) ?? [])].map(
			(video) => video.id,
		),
		db,
	)

	scored = excludeWatched(scored, watchedIds(candidates.videos, history))

	// Fetch feedback exclusions (applied at sample time so caches aren't invalidated).
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const feedbackRows = await (db as typeof defaultDb)
		.select({ kind: feedFeedbackTable.kind, targetId: feedFeedbackTable.targetId })
		.from(feedFeedbackTable)
		.where(eq(feedFeedbackTable.userId, user.id))

	/*
	 * Hidden videos and channels leave the feed too, but they are read here only to filter: hiding
	 * is never a recommendation signal.
	 */
	const hidden = hiddenIds(user.id, db)

	/*
	 * Ratings steer the feed at fetch time, so a new rating takes effect without rebuilding the
	 * cached pools: dislikes leave every pool and channel affinity rescales the scores below.
	 */
	const ratings = loadRatingSignals(user.id, db)

	const excludedVideoIds = new Set([
		...feedbackRows.filter((r) => r.kind === 'video').map((r) => r.targetId),
		...hidden.videos,
		...ratings.dislikedVideoIds,
	])

	const excludedChannelIds = new Set([
		...feedbackRows.filter((r) => r.kind === 'channel').map((r) => r.targetId),
		...hidden.channels,
	])

	scored = scored.filter(
		(c) => !excludedVideoIds.has(c.video.id) && !excludedChannelIds.has(c.video.channel.id ?? ''),
	)

	/*
	 * AiSList channels stay out of recommendations only: a subscription to one still shows up, so
	 * this set is kept apart from the per-user exclusions that also filter the subscription pool.
	 */
	const recommendationExcludedChannelIds = new Set([
		...excludedChannelIds,
		...(user.preferences.hideAiChannels ? aislistChannelIds(db) : []),
	])

	scored = withChannelAffinity(scored, ratings)

	let rec = pooled

	if (rec) {
		rec = {
			...rec,
			videos: excludeWatched(
				rec.videos,
				watchedIds(
					rec.videos.map(({ video }) => video),
					history,
				),
			),
		}
	}

	if (!rec || rec.expiresAt <= Date.now()) {
		const generation = poolGeneration(key)
		const buildKey = `${key}\0${signature}\0${generation}`

		// Related videos come from `/next`: while it is paused, a build would only fail and delay the next one.
		const paused = isYoutubeDegraded() || circuitStates()['innertube-next'] === 'open'

		if (!paused && !recommendationBuilds.has(buildKey)) {
			const build = loadRecommendations(
				scored,
				new Set(subscriptions),
				user,
				db,
				fetchRelated,
				excludedVideoIds,
				recommendationExcludedChannelIds,
				ratings,
			)
				.then((videos) => {
					if (videos) {
						publishRecommendationPool(key, signature, videos, db, generation)
					} else {
						retryRecommendationPoolSoon(key, signature, generation)
					}
				})
				// oxlint-disable-next-line typescript/strict-void-return
				.finally(() => recommendationBuilds.delete(buildKey))

			recommendationBuilds.set(buildKey, build)
		}
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const signalsDb = db as typeof defaultDb

	const skipped = await cached(`feed:skipped-channels:${user.id}`, SIGNAL_TTL_MS, async () => {
		const channels = await skippedChannels(user.id, signalsDb)

		return channels
	})

	const recCandidates = withChannelAffinity(
		(rec?.videos ?? []).filter(
			(c) =>
				!excludedVideoIds.has(c.video.id) &&
				!recommendationExcludedChannelIds.has(c.video.channel.id ?? '') &&
				isRecommendable(c.video, user.preferences),
		),
		ratings,
	)

	// Adaptive subscription:recommendation ratio.
	const activity = await cached(`feed:source-ctr:${user.id}`, SIGNAL_TTL_MS, async () => {
		const counts = await sourceCtr(user.id, signalsDb)

		return counts
	})

	/*
	 * The kind settings drop subscription VODs at sample time, like the recommendations above. The
	 * cached pool keeps them, so changing a setting needs no rebuild and VODs still seed recommendations.
	 */
	const subCandidates = scored.filter((c) => isRecommendable(c.video, user.preferences))

	const shown = recentlyShown(user, db)
	const subs = splitByShown(subCandidates, shown)
	const recs = splitByShown(lowerSkipped(recCandidates, skipped), shown)

	// Pools are shared and cached: copy each video to attach this account's progress.
	// `pickFeed` creates these wrappers; only the cached video needs a per-request copy.
	return fillLastRow(
		pickFeed(
			[
				{ subscription: subs.fresh, recommendation: recs.fresh },
				{ subscription: subs.resting, recommendation: recs.resting },
			],
			recommendationShare(activity),
		),
	).map((item) =>
		Object.assign(item, {
			video: { ...item.video, progress: history.get(item.video.id) ?? null },
		}),
	)
}

/**
 * Backward-compatible wrapper: returns `VideoCardData[]` (source info stripped).
 * Existing tests and any other callers that don't need source info use this.
 */
export async function fetchFeed(
	user: User,
	db: Db = defaultDb,
	fetchRelated: (videoId: string) => Promise<RelatedVideo[]> = fetchRelatedForFeed(db),
): Promise<VideoCardData[]> {
	// oxlint-disable-next-line unicorn/no-await-expression-member
	return (await fetchFeedFull(user, db, fetchRelated)).map((item) => item.video)
}

/**
 * Marks the user's recommendation pool stale, because a rating changed the seeds the pool was
 * built from (likes, and dislikes that filter watched and subscription seeds). The stale pool
 * keeps serving (minus current exclusions) until the rebuild the next feed request starts replaces
 * it, so a rating never leaves Home without recommendations. Builds already in flight are
 * discarded, and the next request starts a fresh one. Affinity and dislikes also apply to the
 * cached pools at fetch time, so they take effect before the rebuild finishes.
 */
export function invalidateRecommendationPool(userId: string, db: Db = defaultDb): void {
	poolGenerations.set(userId, poolGeneration(userId) + 1)

	const pool = recommendationPools.get(userId)

	if (pool) {
		pool.expiresAt = 0
	}

	// A build that started with the old seeds must not publish over the next one.
	currentSubscriptionSignatures.delete(userId)
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- Both LibraryDb variants support synchronous writes.
	const database = db as typeof defaultDb

	database
		.update(feedRecommendationPoolsTable)
		.set({ builtAt: new Date(0) })
		.where(eq(feedRecommendationPoolsTable.userId, userId))
		.run()
}

/**
 * Publish a completed background build only while its subscription snapshot and rating
 * generation are still current.
 */
// oxlint-disable-next-line eslint/max-params -- The optional DB keeps the existing pool arguments injectable for background builds and tests.
export function publishRecommendationPool(
	userId: string,
	signature: string,
	videos: Candidate[],
	db: Db = defaultDb,
	generation = poolGeneration(userId),
): void {
	if (
		currentSubscriptionSignatures.get(userId) !== signature ||
		generation !== poolGeneration(userId)
	) {
		return
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- Both LibraryDb variants support synchronous transactions.
	const database = db as typeof defaultDb
	const builtAt = new Date()
	recommendationPools.set(userId, { signature, videos, expiresAt: builtAt.getTime() + 60 * 60_000 })
	database.transaction((tx) => {
		upsertVideos(
			videos.map(({ video }) => recommendationVideoInfo(video)),
			tx,
		)
		persistRecommendationChannels(videos, tx)
		tx.insert(feedRecommendationPoolsTable)
			.values({ userId, signature, builtAt })
			.onConflictDoUpdate({
				target: feedRecommendationPoolsTable.userId,
				set: { signature, builtAt },
			})
			.run()
		tx.delete(feedRecommendationsTable).where(eq(feedRecommendationsTable.userId, userId)).run()

		if (videos.length > 0) {
			tx.insert(feedRecommendationsTable)
				.values(
					videos.map((candidate) => ({
						userId,
						videoId: candidate.video.id,
						score: candidate.score,
					})),
				)
				.run()
		}
	})
}

/**
 * Keeps the last published pool, in memory and in the database, after a rebuild in which every
 * related lookup failed, or which an open circuit cut short, and schedules the next rebuild after a
 * short delay instead of an hour. Without a pool to keep, an empty one stands in until then, unsaved.
 */
function retryRecommendationPoolSoon(userId: string, signature: string, generation: number): void {
	if (
		currentSubscriptionSignatures.get(userId) !== signature ||
		generation !== poolGeneration(userId)
	) {
		return
	}

	const expiresAt = Date.now() + RECOMMENDATION_RETRY_MS
	const pool = recommendationPools.get(userId)

	if (pool?.signature === signature) {
		pool.expiresAt = expiresAt
	} else {
		recommendationPools.set(userId, { signature, videos: [], expiresAt })
	}
}

function recommendationVideoInfo(video: VideoCardData): VideoInfo {
	invariant(video.channel.id !== null, 'recommendations must have a channel id')

	return {
		id: video.id,
		channelId: video.channel.id,
		channelTitle: video.channel.displayName || undefined,
		title: video.title,
		type: video.type,
		duration: video.duration,
		views: video.views,
		publishedAt: video.publishedAt === null ? null : new Date(video.publishedAt),
		scheduledAt: video.scheduledAt === null ? null : new Date(video.scheduledAt),
		membersOnly: video.membersOnly,
		dateExact: false,
	}
}

function persistRecommendationChannels(videos: Candidate[], db: Db): void {
	const channels = new Map(videos.map(({ video }) => [video.channel.id, video.channel]))

	for (const [id, channel] of channels) {
		if (id === null) {
			continue
		}

		/* Cards already proxy avatars; the DB stores upstream URLs for fromDbRow to proxy once. */
		const avatarUrl =
			channel.avatarUrl?.startsWith('/img/usr/') === true
				? `https://yt3.ggpht.com${channel.avatarUrl.slice('/img/usr'.length)}`
				: channel.avatarUrl

		upsertChannelRow(
			{
				id,
				title: channel.displayName || undefined,
				handle: channel.handle ?? undefined,
				avatarUrl: avatarUrl ?? undefined,
			},
			db,
		)
	}
}

async function loadStoredRecommendationPool(
	userId: string,
	signature: string,
	db: Db,
): Promise<RecommendationPool | undefined> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- Both LibraryDb variants support the same select queries.
	const database = db as typeof defaultDb

	const pools = await database
		.select()
		.from(feedRecommendationPoolsTable)
		.where(eq(feedRecommendationPoolsTable.userId, userId))

	const pool = pools.at(0)

	if (!pool || pool.signature !== signature) {
		return undefined
	}

	const rows = await database
		.select({ video: videosTable, channel: channelsTable, score: feedRecommendationsTable.score })
		.from(feedRecommendationsTable)
		.innerJoin(videosTable, eq(feedRecommendationsTable.videoId, videosTable.id))
		.leftJoin(channelsTable, eq(videosTable.channelId, channelsTable.id))
		.where(eq(feedRecommendationsTable.userId, userId))

	return {
		signature,
		expiresAt: pool.builtAt.getTime() + 60 * 60_000,
		videos: rows.map((row) => ({
			video: fromDbRow(row.video, row.channel ?? undefined),
			score: row.score,
		})),
	}
}

/** Simulates a cold process without changing persisted pools. Pending builds retain their guards. */
export function resetFeedPoolsForTests(): void {
	subscriptionPools.clear()
	recommendationPools.clear()
	currentSubscriptionSignatures.clear()
}

/** Test hook for simulating a newer subscription snapshot while an older build is pending. */
export function setCurrentSubscriptionSignature(userId: string, signature: string): void {
	currentSubscriptionSignatures.set(userId, signature)
}

export function recommendationPoolSignature(userId: string): string | undefined {
	return recommendationPools.get(userId)?.signature
}

export interface SubscriptionVideosCursor {
	publishedAt: number
	id: string
}

export interface SubscriptionVideosPage {
	videos: VideoCardData[]
	/** Pass as `cursor` to fetch the next page; null when there isn't one. */
	nextCursor: SubscriptionVideosCursor | null
}

/** The `NOT EXISTS`/`EXISTS` filters that apply the user's hidden videos and channels. */
function hiddenConditions(userId: string, mode: 'exclude' | 'only', database: Db): SQL[] {
	const videoHidden = database
		.select({ one: sql`1` })
		.from(hiddenVideosTable)
		.where(and(eq(hiddenVideosTable.userId, userId), eq(hiddenVideosTable.videoId, videosTable.id)))

	const channelHidden = database
		.select({ one: sql`1` })
		.from(hiddenChannelsTable)
		.where(
			and(
				eq(hiddenChannelsTable.userId, userId),
				eq(hiddenChannelsTable.channelId, videosTable.channelId),
			),
		)

	return [
		notExists(videoHidden),
		mode === 'only' ? exists(channelHidden) : notExists(channelHidden),
	]
}

/**
 * Keeps the subscriptions in `group`, or with `UNGROUPED` those in none. A semi-join, so a channel
 * in several groups still lists each video once. Bound to the user: another account's group is empty.
 */
function groupCondition(userId: string, group: string, database: Db): SQL {
	const { userId: owner, channelId, groupId } = subscriptionGroupChannelsTable

	const member = database
		.select({ one: sql`1` })
		.from(subscriptionGroupChannelsTable)
		.where(
			and(
				eq(owner, userId),
				eq(channelId, subscriptionsTable.channelId),
				group === UNGROUPED ? undefined : eq(groupId, group),
			),
		)

	return group === UNGROUPED ? notExists(member) : exists(member)
}

/**
 * Keeps a video unless it counts as watched: a history row exists and `isWatched` holds for it.
 * With positions not saved every history row means watched (`getHistoryProgress`). Written as the
 * keep side with every operand non-null, so a NULL never drops a row. Needs the history join.
 */
function unwatchedCondition(user: User): SQL {
	const noHistory = isNull(playlistVideosTable.videoId)

	if (!(user.preferences.watchHistory && user.preferences.savePlayerPosition)) {
		return noHistory
	}

	// A null progress or an unknown/zero duration counts as watched, so only a real position short of the ratio stays.
	return sql`(${noHistory}) OR (${playlistVideosTable.progress} IS NOT NULL AND ${videosTable.duration} > 0 AND ${playlistVideosTable.progress} < ${videosTable.duration} * ${WATCHED_RATIO})`
}

/**
 * Builds the `subscriptions ⨝ videos` range query (PLAN.md "Subscription feed" row) without
 * awaiting it, so a test can call `.toSQL()` on it for an `EXPLAIN QUERY PLAN` check. Driving from
 * `subscriptions` (indexed by `userId`) and joining into `videos(channelId, publishedAt)` avoids a
 * full `videos` table scan; the final `ORDER BY` may still need a temp b-tree to merge across
 * channels. Exported for testing.
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function subscriptionVideosQuery(
	user: User,
	opts: {
		types: VideoType[]
		since: Date
		limit: number
		offset?: number
		cursor?: SubscriptionVideosCursor
		withProgress?: boolean
		/**
		 * Which hidden content to show: `exclude` (default) drops hidden videos and hidden channels,
		 * `only` keeps just the hidden channels' videos, `ignore` skips both (the home feed filters
		 * its cached pools per request instead).
		 */
		hidden?: 'exclude' | 'only' | 'ignore'
		/** Leave out what the account has watched, mirroring `isWatched`; applies before the limit. */
		hideWatched?: boolean
		/** Only the channels of this group, or `UNGROUPED`; applies before the limit. */
		group?: string | null
	},
	database: Db,
) {
	const conditions = [
		eq(subscriptionsTable.userId, user.id),
		inArray(videosTable.type, opts.types),
		eq(videosTable.membersOnly, false),
		eq(videosTable.unavailable, false),
		eq(videosTable.unlisted, false),
		gte(videosTable.publishedAt, opts.since),
	]

	const hidden = opts.hidden ?? 'exclude'

	if (hidden !== 'ignore') {
		conditions.push(...hiddenConditions(user.id, hidden, database))
	}

	if (opts.group !== undefined && opts.group !== null) {
		conditions.push(groupCondition(user.id, opts.group, database))
	}

	if (opts.cursor) {
		const cursorDate = new Date(opts.cursor.publishedAt)
		const cursorId = opts.cursor.id
		conditions.push(
			// oxlint-disable-next-line typescript/no-non-null-assertion
			or(
				lt(videosTable.publishedAt, cursorDate),
				// oxlint-disable-next-line unicorn/max-nested-calls
				and(eq(videosTable.publishedAt, cursorDate), lt(videosTable.id, cursorId)),
			)!,
		)
	}

	const withProgress = opts.withProgress ?? true
	const hideWatched = opts.hideWatched === true
	const joinHistory = withProgress || hideWatched

	if (hideWatched) {
		conditions.push(unwatchedCondition(user))
	}

	let query = database
		.select({
			video: videosTable,
			channel: channelsTable,
			progress: sql<
				number | null
			>`${withProgress ? playlistVideosTable.progress : sql`NULL`}`.mapWith(Number),
		})
		.from(subscriptionsTable)
		.innerJoin(videosTable, eq(videosTable.channelId, subscriptionsTable.channelId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.$dynamic()

	if (joinHistory) {
		// A primary-key probe per row for the account's watch progress.
		query = query.leftJoin(
			playlistVideosTable,
			and(
				// oxlint-disable-next-line unicorn/max-nested-calls
				eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')),
				eq(playlistVideosTable.videoId, videosTable.id),
			),
		)
	}

	return query
		.where(and(...conditions))
		.orderBy(desc(videosTable.publishedAt), desc(videosTable.id))
		.limit(opts.limit + 1)
		.offset(opts.offset ?? 0)
}

interface SubscriptionTabQuery {
	types: VideoType[]
	since: Date
	limit: number
	hidden?: 'only'
	group?: string | null
}

/**
 * What each tab of the subscriptions page lists, as `listSubscriptionVideos` options: the page and
 * `GET /api/feed/subscriptions` share it, so the app shows the page's tabs. Hidden is the hidden
 * channels' videos of both kinds, newest first. `group` narrows either tab to one group.
 */
export function subscriptionTabQuery(
	tab: SubscriptionsTab,
	group: string | null = null,
): SubscriptionTabQuery {
	const base = {
		group,
		since: new Date(Date.now() - SUBSCRIPTION_MAX_AGE),
		limit: SUBSCRIPTIONS_PAGE_SIZE,
	}

	if (tab === 'latest') {
		return { ...base, types: ['video'] }
	}

	return { ...base, types: ['video', 'vod'], hidden: 'only' }
}

/**
 * What the Live page's "Past streams" lists: the finished streams (VODs) of subscribed channels,
 * newest first. `GET /api/feed/live` shares it with the page.
 */
export function pastStreamsQuery(): SubscriptionTabQuery {
	return {
		since: new Date(Date.now() - SUBSCRIPTION_MAX_AGE),
		limit: SUBSCRIPTIONS_PAGE_SIZE,
		types: ['vod'],
	}
}

/** A list that pages subscription videos by keyset: a subscriptions tab, or the Live page's past streams. */
export type SubscriptionVideoList = SubscriptionsTab | 'live'

const keysetSchema = type({ publishedAt: 'number.integer >= 0', id: 'string > 0' })

/*
 * Every list pages the same query over `(publishedAt, id)`, so one list's keyset would decode on
 * another and answer a page of the wrong list. Each list has its own kind instead (R8), and so does
 * each group of a tab.
 */
function subscriptionsCursor(
	list: SubscriptionVideoList,
	group: string | null,
): CursorKind<typeof keysetSchema> {
	const name = list === 'live' ? 'feed-live' : `feed-subscriptions:${list}`

	return cursorKind(group === null ? name : `${name}:${group}`, keysetSchema)
}

/** A page's `nextCursor` as the opaque string API clients send back; null on the last page. */
export function encodeSubscriptionCursor(
	list: SubscriptionVideoList,
	cursor: SubscriptionVideosCursor | null,
	group: string | null = null,
): string | null {
	return cursor === null ? null : encodeCursor(subscriptionsCursor(list, group), cursor)
}

/** Inverse of `encodeSubscriptionCursor`; 400 `INVALID_CURSOR` when `value` is not a cursor of this list. */
export function decodeSubscriptionCursor(
	list: SubscriptionVideoList,
	value: string,
	group: string | null = null,
): SubscriptionVideosCursor {
	return decodeCursor(subscriptionsCursor(list, group), value)
}

/** The cutoffs to read a page from, nearest first, ending at the caller's own `since`. */
function scanStarts({ since, cursor }: { since: Date; cursor?: SubscriptionVideosCursor }): Date[] {
	const newest = cursor?.publishedAt ?? Date.now()
	const windows = SCAN_WINDOWS.map((days) => new Date(newest - days * DAY))

	return [...windows.filter((start) => start > since), since]
}

/**
 * The DB-backed subscription feed (PLAN.md Step 3): `subscriptions ⨝ videos`, newest first,
 * excluding `membersOnly`, `unavailable` and `unlisted`, with a keyset cursor on `(publishedAt, id)`.
 * Exported for the subscriptions page and for testing the query plan/performance directly.
 */
export async function listSubscriptionVideos(
	user: User,
	opts: {
		types?: VideoType[]
		/** Internal home-feed pool may exceed the user-facing pagination cap. */
		candidatePool?: boolean
		/** Required: an unbounded scan takes 178ms at 600k rows. Callers pass a cutoff (30d). */
		since: Date
		limit?: number
		offset?: number
		cursor?: SubscriptionVideosCursor
		hidden?: 'exclude' | 'only' | 'ignore'
		hideWatched?: boolean
		group?: string | null
	},
	db: Db = defaultDb,
): Promise<SubscriptionVideosPage> {
	const types = opts.types ?? SUBSCRIPTION_TYPES

	const limit = Math.min(
		Math.max(opts.limit ?? SUBSCRIPTIONS_PAGE_SIZE, 1),
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		opts.candidatePool ? FEED_CANDIDATE_LIMIT : 100,
	)

	const withProgress =
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		!opts.candidatePool && user.preferences.watchHistory && user.preferences.savePlayerPosition

	const query = {
		types,
		limit,
		offset: opts.offset,
		cursor: opts.cursor,
		withProgress,
		hidden: opts.hidden,
		hideWatched: opts.hideWatched,
		group: opts.group,
	}

	let rows: Awaited<ReturnType<typeof subscriptionVideosQuery>> = []

	for (const since of scanStarts(opts)) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- a wider range is read only when the one before didn't fill the page
		rows = await subscriptionVideosQuery(user, { ...query, since }, db)

		if (rows.length > limit) {
			break
		}
	}

	const hasMore = rows.length > limit
	const page = hasMore ? rows.slice(0, limit) : rows

	const videos = page.map(({ video, channel, progress }) => {
		const card = fromDbRow(video, channel ?? undefined)

		return { ...card, progress: withProgress ? progress : null }
	})

	const last = page.at(-1)

	const nextCursor =
		hasMore && last?.video.publishedAt
			? { publishedAt: last.video.publishedAt.getTime(), id: last.video.id }
			: null

	return { videos, nextCursor }
}

/**
 * Fetches live only for subscribed channels never seen before (`channels.refreshedAt IS NULL` or
 * the row doesn't exist yet). Already-refreshed channels are left for DATA-2's refresh job — this
 * is what makes a warm subscriptions page render with zero YouTube requests. `seedChannel` is
 * injectable for testing without touching the network. Exported for testing.
 */
// oxlint-disable-next-line eslint/max-params
export async function ensureChannelsSeeded(
	channelIds: string[],
	db: Db,
	seedChannel: (id: string) => Promise<Upload[]> | Promise<void> = getChannelUploads,
	onSeeded?: (done: number, total: number) => void,
	signal?: AbortSignal,
): Promise<void> {
	if (channelIds.length === 0 || isYoutubeDegraded()) {
		return
	}

	const rows = await db
		.select({ id: channelsTable.id, refreshedAt: channelsTable.refreshedAt })
		.from(channelsTable)
		.where(inIds(channelsTable.id, channelIds))

	const seen = new Set(rows.filter((row) => row.refreshedAt !== null).map((row) => row.id))
	const unseen = channelIds.filter((id) => !seen.has(id))
	let done = 0
	onSeeded?.(done, unseen.length)

	if (unseen.length > 0) {
		await mapLimit(unseen, 8, async (id) => {
			/* A cancelled warm-up lets the fetches in flight finish and skips the rest. */
			if (signal?.aborted === true) {
				return null
			}

			try {
				return await seedChannel(id)
			} finally {
				// oxlint-disable-next-line eslint/no-plusplus
				onSeeded?.(++done, unseen.length)
			}
		})
	}
}

/**
 * Does ahead of time what the first Home and Subscriptions renders would otherwise do inline, e.g.
 * right after a subscriptions import: seeds never-refreshed subscribed channels (which also fills in
 * the sidebar's channel info), then rebuilds the home feed's pools, waiting for recommendations.
 * Seeding is shared with concurrent page renders through `cached`, so nothing is fetched twice.
 */
// oxlint-disable-next-line eslint/max-params -- the signal joins the long-standing (user, progress, db) arguments
export async function warmFeeds(
	user: User,
	onProgress: (progress: ImportProgress) => void,
	db: Db = defaultDb,
	signal?: AbortSignal,
): Promise<void> {
	const subscriptions = [...new Set(await getSubscriptions(user, db))]
	await ensureChannelsSeeded(
		subscriptions,
		db,
		getChannelUploads,
		(done, total) => {
			onProgress({ phase: 'channels', done, total })
		},
		signal,
	)

	/*
	 * A Home visit while channels were still seeding cached pools built from partial data, so they
	 * go even when the warm-up was cancelled and doesn't rebuild them.
	 */
	subscriptionPools.delete(user.id)
	recommendationPools.delete(user.id)

	if (signal?.aborted === true) {
		return
	}

	onProgress({ phase: 'feed' })
	await fetchFeedFull(user, db)
	await settleRecommendationBuilds(user.id)
}

/** Resolves once the user's background recommendation builds have published or failed. */
export async function settleRecommendationBuilds(userId: string): Promise<void> {
	await Promise.allSettled(
		// oxlint-disable-next-line anti-slop/no-array-filter-map
		[...recommendationBuilds]
			.filter(([key]) => key.startsWith(`${userId}\0`))
			// oxlint-disable-next-line typescript/promise-function-async
			.map(([, build]) => build),
	)
}

/**
 * Whether any subscribed channel can have a live stream. `hasStreams` is null until a refresh
 * learns it, so unknown counts as "may be live"; only a channel known never to stream is skipped.
 */
async function anySubscribedChannelMayStream(userId: string, database: Db): Promise<boolean> {
	const mayStream = or(isNull(channelsTable.hasStreams), eq(channelsTable.hasStreams, true))

	const rows = await database
		.select({ one: sql`1` })
		.from(subscriptionsTable)
		.innerJoin(channelsTable, eq(channelsTable.id, subscriptionsTable.channelId))
		.where(and(eq(subscriptionsTable.userId, userId), mayStream))
		.limit(1)

	return rows.length > 0
}

/** Whether the user hid any channel, so the hidden-only tab can have rows at all. */
async function hasHiddenChannels(userId: string, database: Db): Promise<boolean> {
	const rows = await database
		.select({ one: sql`1` })
		.from(hiddenChannelsTable)
		.where(eq(hiddenChannelsTable.userId, userId))
		.limit(1)

	return rows.length > 0
}

/**
 * Reads live candidates from SQLite and confirms only their channels, so an ended stream
 * doesn't stay live until the next refresh job pass. Upstream failures keep the stored cards.
 */
async function liveSubscriptionVideos(
	user: User,
	database: Db,
	fetchStreams: typeof getChannelStreams,
): Promise<VideoCardData[]> {
	const rows = await database
		.select({ video: videosTable, channel: channelsTable })
		.from(subscriptionsTable)
		.innerJoin(videosTable, eq(videosTable.channelId, subscriptionsTable.channelId))
		.innerJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(
			and(
				eq(subscriptionsTable.userId, user.id),
				eq(videosTable.type, 'livestream'),
				isNull(videosTable.scheduledAt),
				eq(videosTable.unavailable, false),
				...hiddenConditions(user.id, 'exclude', database),
			),
		)
		.orderBy(desc(videosTable.startedAt))

	const cards = rows.map(({ video, channel }) => fromDbRow(video, channel))

	/* Confirming reads channel pages, so an RSS outage alone doesn't stop it. */
	if (isBrowseDegraded()) {
		return cards.map((card) => ({ ...card, liveViewers: null }))
	}

	const channelIds = [...new Set(rows.map(({ channel }) => channel.id))]

	const confirmations = await mapLimit(channelIds, 4, async (id) => {
		try {
			const uploads = await fetchStreams(id, database)
			upsertVideos(
				uploads.map((upload) => uploadToVideoInfo(upload)),
				database,
			)

			return {
				id,
				/* Each live stream's viewers, which only this fresh listing knows: `videos.views` is the total. */
				viewers: new Map(
					uploads
						.filter((upload) => upload.type === 'livestream' && upload.scheduledAt === null)
						.map((upload) => [upload.id, upload.liveViewers ?? null]),
				),
			}
		} catch (error) {
			invariant.warn(`[feed] live confirmation failed for ${id}:`, error)

			return { id, viewers: null }
		}
	})

	const viewersByChannel = new Map(confirmations.map(({ id, viewers }) => [id, viewers]))

	return cards.flatMap((card) => {
		const viewers = viewersByChannel.get(card.channel.id ?? '') ?? null

		/* An unconfirmed channel keeps its stored cards, with no count to show. */
		if (viewers === null) {
			return [{ ...card, liveViewers: null }]
		}

		return viewers.has(card.id) ? [{ ...card, liveViewers: viewers.get(card.id) ?? null }] : []
	})
}

/**
 * The "Live now" strip: the user's subscribed channels' live streams. A scan that cannot return rows
 * still walks the user's subscription videos, so it is skipped when no channel may stream.
 */
async function loadLiveSubscriptionVideos(
	user: User,
	db: Db = defaultDb,
	fetchStreams: typeof getChannelStreams = getChannelStreams,
): Promise<VideoCardData[]> {
	if (!(await anySubscribedChannelMayStream(user.id, db))) {
		return []
	}

	return liveSubscriptionVideos(user, db, fetchStreams)
}

/** The Live page's list, which also hands its count to the sidebar badge's memo. */
export async function listLiveSubscriptionVideos(
	user: User,
	db: Db = defaultDb,
	fetchStreams: typeof getChannelStreams = getChannelStreams,
): Promise<VideoCardData[]> {
	const live = await loadLiveSubscriptionVideos(user, db, fetchStreams)

	/* The list is upstream-confirmed just now, so the badge must not keep serving an older count. */
	primeCached(liveCountKey(user), LIVE_COUNT_TTL, liveChannelCount(live))

	return live
}

/**
 * Whether a list's first page is empty only because "Hide watched" removed every recent video in it,
 * which the page shows as "All caught up". `page` is the first page of `query` as listed with the
 * filter.
 */
export async function isCaughtUp(
	user: User,
	{ query, page }: { query: SubscriptionTabQuery; page: SubscriptionVideosPage },
	db: Db = defaultDb,
): Promise<boolean> {
	if (!user.preferences.hideWatched || page.videos.length > 0) {
		return false
	}

	const unfiltered = await listSubscriptionVideos(user, { ...query, limit: 1 }, db)

	return unfiltered.videos.length > 0
}

/**
 * Subscription uploads read from the DB for the subscriptions page. Live streams and VODs moved to
 * the Live page (`fetchLiveVideos`), so this does no per-channel live check. `group` narrows both
 * tabs to one group.
 */
export async function fetchSubscriptionVideos(
	user: User,
	db: Db = defaultDb,
	group: string | null = null,
): Promise<{
	latestVideos: VideoCardData[]
	hiddenVideos: VideoCardData[]
	/** Tabs that are empty only because "Hide watched" removed every recent video. */
	caughtUp: Record<SubscriptionsTab, boolean>
}> {
	const subscriptions = [...new Set(await getSubscriptions(user, db))].toSorted()

	if (subscriptions.length === 0) {
		return {
			latestVideos: [],
			hiddenVideos: [],
			caughtUp: { latest: false, hidden: false },
		}
	}

	await ensureChannelsSeeded(subscriptions, db)

	const { hideWatched } = user.preferences
	const latestQuery = subscriptionTabQuery('latest', group)
	const hiddenQuery = subscriptionTabQuery('hidden', group)

	const noHiddenVideos: SubscriptionVideosPage = { videos: [], nextCursor: null }
	const hasHidden = await hasHiddenChannels(user.id, db)

	const [latest, hiddenFeed] = await Promise.all([
		listSubscriptionVideos(user, { ...latestQuery, hideWatched }, db),
		hasHidden ? listSubscriptionVideos(user, { ...hiddenQuery, hideWatched }, db) : noHiddenVideos,
	])

	const [latestCaughtUp, hiddenCaughtUp] = await Promise.all([
		isCaughtUp(user, { query: latestQuery, page: latest }, db),
		isCaughtUp(user, { query: hiddenQuery, page: hiddenFeed }, db),
	])

	return {
		latestVideos: latest.videos,
		hiddenVideos: hiddenFeed.videos,
		caughtUp: { latest: latestCaughtUp, hidden: hiddenCaughtUp },
	}
}

/**
 * The Live page's data: the live streams of subscribed channels, the first page of past streams and
 * whether Hide watched emptied that page. Channels never seen before are seeded first, as on the
 * subscriptions page, so their finished streams are in the DB.
 */
export async function fetchLiveVideos(
	user: User,
	db: Db = defaultDb,
	fetchStreams: typeof getChannelStreams = getChannelStreams,
): Promise<{ liveVideos: VideoCardData[]; pastStreams: VideoCardData[]; caughtUp: boolean }> {
	const subscriptions = [...new Set(await getSubscriptions(user, db))].toSorted()

	if (subscriptions.length === 0) {
		return { liveVideos: [], pastStreams: [], caughtUp: false }
	}

	await ensureChannelsSeeded(subscriptions, db)

	/* Live first: confirming a channel persists the streams that just ended, which the past list then includes. */
	const liveVideos = await listLiveSubscriptionVideos(user, db, fetchStreams)

	const past = await listSubscriptionVideos(
		user,
		{ ...pastStreamsQuery(), hideWatched: user.preferences.hideWatched },
		db,
	)

	return {
		liveVideos,
		pastStreams: past.videos,
		caughtUp: await isCaughtUp(user, { query: pastStreamsQuery(), page: past }, db),
	}
}

const LIVE_COUNT_TTL = 60_000

function liveCountKey(user: User): string {
	return `feed:live-count:${user.id}`
}

/** How many distinct channels the live videos belong to. */
export function liveChannelCount(videos: VideoCardData[]): number {
	return new Set(videos.flatMap(({ channel }) => (channel.id === null ? [] : [channel.id]))).size
}

/**
 * How many subscribed channels are live right now, for the sidebar's Live badge. Memoized per user
 * for a minute (`cached` also serves a stale count while it refreshes), because the sidebar asks on
 * every page and counting confirms each live channel upstream. The Live page primes the same memo
 * with its own fresh list.
 */
export async function countLiveChannels(
	user: User,
	db: Db = defaultDb,
	fetchStreams: typeof getChannelStreams = getChannelStreams,
): Promise<number> {
	/* Loads without priming: the memo is about to store this result itself. */
	const count = await cached(liveCountKey(user), LIVE_COUNT_TTL, async () =>
		liveChannelCount(await loadLiveSubscriptionVideos(user, db, fetchStreams)),
	)

	return count
}

/**
 * Related videos for each seed whose lookup succeeded, paired with that seed so a failed lookup
 * can't hand its weight to another seed's results. `undefined` when there were seeds and every
 * lookup failed, or when the circuit cut some off: a half-open one lets a single lookup through, and
 * a pool from that one would replace a full pool for an hour.
 */
async function lookUpRelated<Seed extends { videoId: string }>(
	seeds: readonly Seed[],
	fetchRelated: (videoId: string) => Promise<RelatedVideo[]>,
): Promise<{ seed: Seed; videos: RelatedVideo[] }[] | undefined> {
	// oxlint-disable-next-line typescript/promise-function-async
	const lookups = await mapLimitSettled(seeds, 4, (seed) => fetchRelated(seed.videoId))

	const cutOff = lookups.some(
		(lookup) => lookup.status === 'rejected' && lookup.reason instanceof CircuitOpenError,
	)

	if (cutOff || (lookups.length > 0 && lookups.every((lookup) => lookup.status === 'rejected'))) {
		return undefined
	}

	// `mapLimitSettled` keeps each outcome at its seed's index.
	return lookups.flatMap((lookup, index) =>
		lookup.status === 'fulfilled' ? [{ seed: seeds[index], videos: lookup.value }] : [],
	)
}

/** Like and history seeds decay by 0.5^(ageDays/7) to a floor; subscription picks weigh 1. */
function seedWeight(addedAt: Date | null): number {
	if (!addedAt) {
		return 0.5
	}

	const ageDays = (Date.now() - addedAt.getTime()) / DAY

	return Math.max(SEED_WEIGHT_MIN, 0.5 ** (ageDays / 7))
}

/** The liked, watched and subscription videos one build looks up related videos for, weighted. */
function pickRelatedSeeds(
	candidates: Candidate[],
	watches: { videoId: string; addedAt: Date | null }[],
	ratings: RatingSignals,
): { videoId: string; weight: number }[] {
	const chosen = new Set<string>()

	/** Seeds from one source. A video from an earlier one, or a disliked one, doesn't seed. */
	function choose<T extends { videoId: string }>(
		rows: T[],
		quota: { total: number; kept: number },
	): T[] {
		const seeds = rotateSeeds(
			rows.filter(({ videoId }) => !ratings.dislikedVideoIds.has(videoId) && !chosen.has(videoId)),
			quota,
		)

		for (const { videoId } of seeds) {
			chosen.add(videoId)
		}

		return seeds
	}

	const tasteSeeds = [
		...choose(
			ratings.likedSeeds.map(({ videoId, ratedAt }) => ({ videoId, addedAt: ratedAt })),
			LIKED_SEEDS,
		),
		...choose(watches, WATCHED_SEEDS),
	].map(({ videoId, addedAt }) => ({ videoId, weight: seedWeight(addedAt) }))

	const total = Math.min(SUBSCRIPTION_SEEDS.total, RELATED_LOOKUPS_MAX - tasteSeeds.length)

	const subscriptionSeeds = choose(
		pickSeeds(candidates).map(({ id }) => ({ videoId: id, weight: 1 })),
		{ total, kept: Math.max(0, total - SUBSCRIPTION_SEEDS.drawn) },
	)

	return [...tasteSeeds, ...subscriptionSeeds]
}

/**
 * Builds the recommendation pool from related lookups on the user's seeds. Returns `undefined`
 * when every lookup failed or an open circuit cut some off, so an outage doesn't pass for a build
 * that found nothing. A build in which only some lookups failed otherwise returns what the others
 * found.
 */
// oxlint-disable-next-line eslint/max-params
async function loadRecommendations(
	candidates: Candidate[],
	subscribed: Set<string>,
	user: User,
	db: Db,
	fetchRelated: (videoId: string) => Promise<RelatedVideo[]> = fetchRelatedForFeed(db),
	excludedVideoIds = new Set<string>(),
	excludedChannelIds = new Set<string>(),
	ratings: RatingSignals = loadRatingSignals(user.id, db),
): Promise<Candidate[] | undefined> {
	const now = Date.now()

	// Watch seeds come from the history; liked seeds from the user's +1 ratings.
	const watches = await db
		.select({ videoId: playlistVideosTable.videoId, addedAt: playlistVideosTable.addedAt })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')))
		.orderBy(desc(playlistVideosTable.addedAt))
		.limit(SEED_CANDIDATES)

	const likedIds = new Set(ratings.likedSeeds.map((row) => row.videoId))
	const seeds = pickRelatedSeeds(candidates, watches, ratings)
	const related = await lookUpRelated(seeds, fetchRelated)

	if (!related) {
		return undefined
	}

	const cutoff = now - RECOMMENDATION_MAX_AGE

	const merged = new Map<
		string,
		{
			video: RelatedVideo
			hits: number
			likedHits: number
			maxSeedWeight: number
		}
	>()

	const relatedVideos = related.flatMap(({ videos }) => videos)

	const watched = watchedIds(
		relatedVideos.map((video) => ({ id: video.id, duration: video.durationSeconds })),
		await getHistoryProgress(
			user,
			relatedVideos.map((video) => video.id),
			db,
		),
	)

	for (const { seed, videos } of related) {
		for (const video of videos) {
			if (
				subscribed.has(video.channelId) ||
				video.uploadedAt < cutoff ||
				!isRecommendable({ type: video.type }, ALL_KINDS) ||
				excludedVideoIds.has(video.id) ||
				excludedChannelIds.has(video.channelId)
			) {
				continue
			}

			if (watched.has(video.id)) {
				continue
			}

			const entry = merged.get(video.id)
			const likedHit = likedIds.has(seed.videoId) ? 1 : 0
			const { weight } = seed

			if (entry) {
				entry.hits += 1
				entry.likedHits += likedHit
				entry.maxSeedWeight = Math.max(entry.maxSeedWeight, weight)
			} else {
				merged.set(video.id, { video, hits: 1, likedHits: likedHit, maxSeedWeight: weight })
			}
		}
	}

	return [...merged.values()]
		.map(({ video, hits, likedHits, maxSeedWeight }) => ({
			// Seed decay × like-seed bonus; channel affinity is applied per request, not cached here.
			score:
				applyLikeSeedBonus(
					score(video.views, video.uploadedAt) * (1 + 0.5 * (hits - 1)),
					likedHits,
				) * maxSeedWeight,
			video: fromLockupVideo(video),
		}))
		.toSorted((a, b) => b.score - a.score)
		.slice(0, RECOMMENDATION_POOL_SIZE)
}

/*
 * Copies of the candidates scored by the user's affinity for their channels; the pools' own are
 * untouched. Users without ratings get the same array back, with no per-candidate allocation.
 */
function withChannelAffinity(candidates: Candidate[], ratings: RatingSignals): Candidate[] {
	const { channelMultipliers } = ratings

	if (channelMultipliers.size === 0) {
		return candidates
	}

	return candidates.map((candidate) => ({
		video: candidate.video,
		score: candidate.score * (channelMultipliers.get(candidate.video.channel.id ?? '') ?? 1),
	}))
}

export function relativeScore(video: VideoCardData, median: number): number {
	const age = Math.max(0, Date.now() - (video.publishedAt ?? 0))

	return Math.log1p(video.views / Math.max(median, 1)) * 0.5 ** (age / RECENCY_HALF_LIFE)
}

export async function channelMedianViews(
	channelIds: string[],
	db: Db,
): Promise<Map<string, number>> {
	if (channelIds.length === 0) {
		return new Map()
	}

	const ranked = db
		.select({
			channelId: videosTable.channelId,
			views: videosTable.views,
			rank: sql<number>`row_number() over (partition by ${videosTable.channelId} order by ${videosTable.publishedAt} desc)`.as(
				'rank',
			),
		})
		.from(videosTable)
		.where(
			and(
				inIds(videosTable.channelId, channelIds),
				inArray(videosTable.type, FEED_TYPES),
				eq(videosTable.unavailable, false),
				eq(videosTable.membersOnly, false),
				sql`${videosTable.views} is not null`,
			),
		)
		.as('ranked_channel_videos')

	const rows = await db
		.select({ channelId: ranked.channelId, views: ranked.views })
		.from(ranked)
		.where(lte(ranked.rank, 30))

	const grouped = new Map<string, number[]>()

	for (const row of rows) {
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (row.channelId && row.views !== null) {
			const values = grouped.get(row.channelId) ?? []

			if (values.length < 30) {
				values.push(row.views)
			}

			grouped.set(row.channelId, values)
		}
	}

	return new Map(
		[...grouped].map(([id, values]) => {
			const sorted = values.toSorted((a, b) => a - b),
				middle = Math.floor(sorted.length / 2)

			return [
				id,
				sorted.length % 2
					? sorted[middle]
					: ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2,
			]
		}),
	)
}

/**
 * Lowers the odds of a channel whose recommendations the user keeps skipping. Weak on purpose: that
 * takes only three cards nobody opened, perhaps all from one page.
 */
const SKIPPED_CHANNEL_WEIGHT = 0.5

/** Most items one source fills while the other has any left, even resting ones: four fifths. */
const SOURCE_LIMIT = 0.8 * FEED_SIZE

/** Positions with the tighter channel cap: six rows of four cards. */
const FEED_TOP = 2 * FEED_ROW_MULTIPLE

/* Keeps one channel from filling the top of the feed: at most 2 entries in the first 24, 4 after. */
function withinChannelCap(count: number, position: number): boolean {
	return count < (position < FEED_TOP ? 2 : 4)
}

export function diversify(items: VideoCardData[]): VideoCardData[] {
	const result: VideoCardData[] = [],
		counts = new Map<string, number>()

	for (const video of items) {
		const id = video.channel.id ?? '',
			count = counts.get(id) ?? 0

		if (!withinChannelCap(count, result.length)) {
			continue
		}

		counts.set(id, count + 1)
		result.push(video)
	}

	return result
}

/*
 * Drops the trailing items that would leave a partial grid row. Only a feed that exhausted both
 * pools is short of `FEED_SIZE` (few subscriptions, per-channel caps, duplicates), and a feed under
 * one row stays as it is.
 */
export function fillLastRow<T>(items: T[]): T[] {
	return items.length < FEED_ROW_MULTIPLE
		? items
		: items.slice(0, items.length - (items.length % FEED_ROW_MULTIPLE))
}

/**
 * Popular recent candidates, SUBSCRIPTION_SEED_CANDIDATES at most: each channel's best and a random
 * other one, so a few channels that all fit in one build still give the next build other seeds.
 * `candidates` are already type-filtered by the DB query (`FEED_TYPES`); only recency is
 * re-checked here against the narrower `SEED_MAX_AGE` window.
 */
export function pickSeeds(candidates: Candidate[]): VideoCardData[] {
	const cutoff = Date.now() - SEED_MAX_AGE

	const byChannel = Map.groupBy(
		candidates.filter(({ video }) => video.publishedAt !== null && video.publishedAt >= cutoff),
		({ video }) => video.channel.id ?? '',
	)

	return [...byChannel.values()]
		.flatMap((channelVideos) =>
			rotateSeeds(
				channelVideos.toSorted((a, b) => b.score - a.score),
				{ total: SEEDS_PER_CHANNEL, kept: 1 },
			),
		)
		.toSorted((a, b) => b.score - a.score)
		.slice(0, SUBSCRIPTION_SEED_CANDIDATES)
		.map(({ video }) => video)
}

/**
 * `total` seeds out of `candidates`, which come best first (for likes and watches, newest first):
 * the first `kept` ones, then a random draw from the rest, so each build finds related videos the
 * last one didn't.
 */
export function rotateSeeds<T>(
	candidates: T[],
	{ total, kept }: { total: number; kept: number },
	rng = Math.random,
): T[] {
	const drawn = candidates
		.slice(kept)
		.map((candidate) => ({ candidate, key: rng() }))
		.toSorted((a, b) => b.key - a.key)
		.map(({ candidate }) => candidate)

	return [...candidates.slice(0, kept), ...drawn].slice(0, total)
}

export function excludeWatched<T extends { video: VideoCardData }>(
	items: T[],
	watched: Set<string>,
): T[] {
	return items.filter(({ video }) => !watched.has(video.id))
}

export function applyLikeSeedBonus(scoreValue: number, likedSeedHits: number): number {
	return scoreValue * (likedSeedHits > 0 ? 1.1 : 1)
}

function score(views: number, uploadedAt: number): number {
	const age = Math.max(0, Date.now() - uploadedAt)

	return Math.log10(views + 10) * 0.5 ** (age / RECENCY_HALF_LIFE)
}

/**
 * Weighted random sampling without replacement (Efraimidis–Spirakis), result ordered by key.
 */
export function weightedSample(
	candidates: Candidate[],
	count: number,
	rng = Math.random,
): VideoCardData[] {
	return candidates
		.map((candidate) => ({
			video: candidate.video,
			// The log of rng^(1/score): the same order, but low scores don't all underflow to 0 and tie.
			key: Math.log(rng()) / Math.max(candidate.score, 1e-9),
		}))
		.toSorted((a, b) => b.key - a.key)
		.slice(0, count)
		.map(({ video }) => video)
}

/** Every candidate, in weighted random order. */
function sampleAll(candidates: Candidate[]): VideoCardData[] {
	return weightedSample(candidates, candidates.length)
}

/**
 * Splits candidates into those to show first and those lately shown, which only fill a feed that runs
 * out of others. The latter start with the one shown longest ago: by score, the best ones would come
 * again on every load.
 */
function splitByShown(candidates: Candidate[], shown: Map<string, number>): FeedQueues {
	const videos = sampleAll(candidates)

	return {
		fresh: videos.filter(({ id }) => !shown.has(id)),
		resting: videos
			.filter(({ id }) => shown.has(id))
			.toSorted((a, b) => (shown.get(a.id) ?? 0) - (shown.get(b.id) ?? 0)),
	}
}

/** Lowers skipped channels rather than dropping them, which would drain the pool on every load. */
function lowerSkipped(candidates: Candidate[], skipped: Set<string>): Candidate[] {
	return candidates.map(({ video, score: value }) => ({
		video,
		score: skipped.has(video.channel.id ?? '') ? value * SKIPPED_CHANNEL_WEIGHT : value,
	}))
}

/** The source to pick from next to keep to `recShare`; null when both are empty or at their limit. */
function nextSource(
	queues: Record<FeedSource, VideoCardData[]>,
	picked: Record<FeedSource, number>,
	{ limit, recShare }: { limit: number; recShare: number },
): FeedSource | null {
	const hasSubscription = queues.subscription.length > 0 && picked.subscription < limit
	const hasRecommendation = queues.recommendation.length > 0 && picked.recommendation < limit

	if (hasSubscription && hasRecommendation) {
		return picked.subscription * recShare <= picked.recommendation * (1 - recShare)
			? 'subscription'
			: 'recommendation'
	}

	if (hasSubscription) {
		return 'subscription'
	}

	return hasRecommendation ? 'recommendation' : null
}

/**
 * Mixes recommendations into subscriptions and keeps picking until `FEED_SIZE` items are chosen or
 * every tier runs out. A tier is used only once the one before it has nothing left, from either
 * source. Lists come in the order to use them. A duplicate video or a channel over its cap is
 * skipped and the next candidate of the same source takes its place, so dropped items never leave
 * the feed short; one skipped for the cap at the top gets another try below it. `recShare` is the fraction of picks that are recommendations (default 0.4 =
 * 3 sub : 2 rec); once one source runs out of a tier, the other fills in, up to `SOURCE_LIMIT`. Returns
 * tagged FeedItem[] so impressions can be recorded with source info.
 */
function pickFeed(tiers: Record<FeedSource, VideoCardData[]>[], recShare: number): FeedItem[] {
	const result: FeedItem[] = []
	const seen = new Set<string>()
	const counts = new Map<string, number>()
	const picked: Record<FeedSource, number> = { subscription: 0, recommendation: 0 }
	const queues: Record<FeedSource, VideoCardData[]> = { subscription: [], recommendation: [] }
	/* Skipped at the top for their channel's cap, which loosens further down. */
	const held: Record<FeedSource, VideoCardData[]> = { subscription: [], recommendation: [] }

	for (const [index, tier] of tiers.entries()) {
		/* What the limit below left of the last tier comes before this one. */
		queues.subscription.push(...tier.subscription)
		queues.recommendation.push(...tier.recommendation)

		while (result.length < FEED_SIZE) {
			const source = nextSource(queues, picked, {
				limit: index === tiers.length - 1 ? FEED_SIZE : SOURCE_LIMIT,
				recShare,
			})

			if (source === null) {
				break
			}

			const video = queues[source].shift()

			if (!video || seen.has(video.id)) {
				continue
			}

			const channel = video.channel.id ?? ''
			const count = counts.get(channel) ?? 0

			if (!withinChannelCap(count, result.length)) {
				if (result.length < FEED_TOP) {
					held[source].push(video)
				}

				continue
			}

			seen.add(video.id)
			counts.set(channel, count + 1)
			picked[source] += 1
			result.push({ video, source })

			if (result.length === FEED_TOP) {
				queues.subscription.unshift(...held.subscription)
				queues.recommendation.unshift(...held.recommendation)
			}
		}
	}

	return result
}

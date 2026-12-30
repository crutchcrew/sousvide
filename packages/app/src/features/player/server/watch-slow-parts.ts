import { getChannelInfo, getChannelSubscribers, type ChannelInfo } from '#/server/channel'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { getDeArrowBranding } from '#/server/dearrow'
import { getDislikeCount } from '#/server/dislikes'
import { getSponsorBlockSegments } from '#/server/sponsorblock'
import { parseViewCount } from '#/server/youtube'

import type { WatchChannel, WatchCounts, WatchDocument, WatchPreferences } from '../api'
import { getLiveStatus, type LiveStatus } from './live-viewers'
import { MISSED, type Deadlines } from './watch-budget'
import type { WatchContext } from './watch-parts'

/** The lookups a document may leave behind (`watch-budget.ts`), started with the rest and read at the deadline. */
export interface SlowLookups {
	channel: Promise<ChannelPage>
	dislikes: Promise<number | null>
	live: Promise<LiveStatus | null>
	segments: Promise<NonNullable<WatchDocument['segments']>> | null
	dearrow: Promise<NonNullable<WatchDocument['dearrow']> | null>
}

/** What the channel page adds to the video's own author data; null where it failed. */
interface ChannelPage {
	info: ChannelInfo | null
	subscribers: number | null
}

const NO_CHANNEL_PAGE: ChannelPage = { info: null, subscribers: null }

async function channelPage({ sources }: WatchContext): Promise<ChannelPage> {
	const { channelId } = await sources.info()

	const [info, subscribers] = await Promise.all([
		getChannelInfo(channelId).catch(() => null),
		getChannelSubscribers(channelId).catch(() => null),
	])

	return { info, subscribers }
}

/** One live lookup gives the count and the title, and only a video that is live gets it (`/next`, two requests). */
async function liveStatus({ videoId, sources }: WatchContext): Promise<LiveStatus | null> {
	const info = await sources.info()
	const status = info.isLive ? await getLiveStatus(videoId) : null

	return status
}

/** The voted title, looked up only for a viewer who wants DeArrow's titles. */
async function dearrowTitle({
	videoId,
	viewer,
}: WatchContext): Promise<NonNullable<WatchDocument['dearrow']> | null> {
	if (!(viewer?.preferences ?? DEFAULT_PREFERENCES).dearrowTitles) {
		return null
	}

	const branding = await getDeArrowBranding([videoId])
	const title = branding.get(videoId)?.title ?? null

	return title === null ? null : { title }
}

/**
 * Starts the slow lookups of the parts in `wanted`. A viewer or an instance that turned a source
 * off never reaches it: `dislikes` is null and `segments` is null (the part's own null).
 */
export function startSlowLookups(
	context: WatchContext,
	preferences: WatchPreferences,
	wanted: { channel: boolean; counts: boolean; segments: boolean; dearrow: boolean },
): SlowLookups {
	const channel = wanted.channel ? channelPage(context) : Promise.resolve(NO_CHANNEL_PAGE)
	const live = wanted.counts ? liveStatus(context) : Promise.resolve(null)

	/* Read at the deadline or never: a rejection must not surface as unhandled meanwhile. */
	// oxlint-disable-next-line eslint/no-empty-function -- The parts read the outcome.
	channel.catch(() => {})
	// oxlint-disable-next-line eslint/no-empty-function -- The counts part reads the outcome.
	live.catch(() => {})

	return {
		channel,
		dislikes:
			wanted.counts && preferences.showDislikes
				? getDislikeCount(context.videoId)
				: Promise.resolve(null),
		live,
		segments:
			wanted.segments && preferences.sponsorblock ? getSponsorBlockSegments(context.videoId) : null,
		dearrow: wanted.dearrow ? dearrowTitle(context) : Promise.resolve(null),
	}
}

/**
 * The `channel` part. The channel page adds the handle, its own avatar and the subscribers, and it
 * gets the budget: when it fails or is late, the video's own author data still names the channel
 * (from `/next`: the avatar and the subscriber text, but no handle).
 */
export async function channelPart(
	{ images, sources }: WatchContext,
	lookups: SlowLookups,
	deadlines: Deadlines,
): Promise<WatchChannel> {
	const [info, document] = await Promise.all([sources.info(), sources.document().catch(() => null)])

	const found = await deadlines.budgeted('channel', lookups.channel)
	const page = found === MISSED ? NO_CHANNEL_PAGE : found

	const authorAvatar =
		document === null || document.authorThumbnail === '' ? null : document.authorThumbnail

	const authorSubscribers = parseViewCount(document?.subCountText)

	return {
		id: info.channelId,
		handle: page.info?.handle ?? null,
		name: page.info?.displayName ?? info.channelName,
		avatarUrl: images.avatar(page.info?.avatarUrl ?? authorAvatar),
		subscribers: page.subscribers ?? (authorSubscribers > 0 ? authorSubscribers : null),
		verified: document?.authorVerified ?? false,
	}
}

/**
 * The `counts` part. Views and likes come with the video. The dislike count gets the budget, and
 * a live count none of it: a client polls it anyway. A failed live lookup rejects, so the part is
 * an error and never a null count, which a client reads as the end of the stream.
 */
export async function countsPart(
	{ sources }: WatchContext,
	lookups: SlowLookups,
	deadlines: Deadlines,
): Promise<WatchCounts> {
	const [info, next] = await Promise.all([sources.info(), sources.next()])

	const [dislikes, live] = await Promise.all([
		deadlines.budgeted('counts', lookups.dislikes),
		deadlines.ready('counts', lookups.live),
	])

	const status = live === MISSED ? null : live

	return {
		views: info.views,
		likes: next.likeCount,
		dislikes: dislikes === MISSED ? null : dislikes,
		liveViewers: status?.viewers ?? null,
		/* Not live, or the lookup is still out: the title the video was loaded with. */
		liveTitle: status?.title ?? (info.title === '' ? null : info.title),
	}
}

/** The `segments` part: null with SponsorBlock off, and null (listed as missed) past the budget. */
export async function segmentsPart(
	lookups: SlowLookups,
	deadlines: Deadlines,
): Promise<WatchDocument['segments']> {
	if (lookups.segments === null) {
		return null
	}

	const segments = await deadlines.budgeted('segments', lookups.segments)

	return segments === MISSED ? null : segments
}

/** The `dearrow` part: null without a voted title, and null (listed as missed) past the budget. */
export async function dearrowPart(
	lookups: SlowLookups,
	deadlines: Deadlines,
): Promise<WatchDocument['dearrow']> {
	const voted = await deadlines.budgeted('dearrow', lookups.dearrow)

	return voted === MISSED ? null : voted
}

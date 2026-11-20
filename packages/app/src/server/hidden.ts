import { and, desc, eq } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import {
	feedFeedbackTable,
	hiddenChannelsTable,
	hiddenVideosTable,
	type FeedFeedbackKind,
} from '#/server/db/schema/feed'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'

export interface ListedVideo {
	id: string
	/** Null while the video isn't cached locally. */
	title: string | null
	channelId: string | null
	channelName: string | null
	duration: number | null
	addedAt: Date
}

export interface ListedChannel {
	id: string
	/** Null while the channel isn't cached locally. */
	name: string | null
	handle: string | null
	avatarUrl: string | null
	addedAt: Date
}

export interface HiddenIds {
	videos: Set<string>
	channels: Set<string>
}

/** Ids the user hid, for filtering a feed. */
export function hiddenIds(userId: string, db: Db = defaultDb): HiddenIds {
	const videos = db
		.select({ id: hiddenVideosTable.videoId })
		.from(hiddenVideosTable)
		.where(eq(hiddenVideosTable.userId, userId))
		.all()

	const channels = db
		.select({ id: hiddenChannelsTable.channelId })
		.from(hiddenChannelsTable)
		.where(eq(hiddenChannelsTable.userId, userId))
		.all()

	return {
		videos: new Set(videos.map((row) => row.id)),
		channels: new Set(channels.map((row) => row.id)),
	}
}

export function setVideoHidden(userId: string, videoId: string, hidden: boolean): void {
	if (hidden) {
		defaultDb.insert(hiddenVideosTable).values({ userId, videoId }).onConflictDoNothing().run()

		return
	}

	defaultDb
		.delete(hiddenVideosTable)
		.where(and(eq(hiddenVideosTable.userId, userId), eq(hiddenVideosTable.videoId, videoId)))
		.run()
}

export function setChannelHidden(userId: string, channelId: string, hidden: boolean): void {
	if (hidden) {
		defaultDb.insert(hiddenChannelsTable).values({ userId, channelId }).onConflictDoNothing().run()

		return
	}

	defaultDb
		.delete(hiddenChannelsTable)
		.where(
			and(eq(hiddenChannelsTable.userId, userId), eq(hiddenChannelsTable.channelId, channelId)),
		)
		.run()
}

/* "Not interested" and "Don't recommend channel" share one table, told apart by `kind`. */
function setFeedback(
	entry: { userId: string; kind: FeedFeedbackKind; targetId: string },
	on: boolean,
): void {
	if (on) {
		defaultDb.insert(feedFeedbackTable).values(entry).onConflictDoNothing().run()

		return
	}

	defaultDb
		.delete(feedFeedbackTable)
		.where(
			and(
				eq(feedFeedbackTable.userId, entry.userId),
				eq(feedFeedbackTable.kind, entry.kind),
				eq(feedFeedbackTable.targetId, entry.targetId),
			),
		)
		.run()
}

/** Marks a video "Not interested", or takes the mark back. A recommendation signal, unlike hiding. */
export function setVideoNotInterested(userId: string, videoId: string, on: boolean): void {
	setFeedback({ userId, kind: 'video', targetId: videoId }, on)
}

/** Marks a channel "Don't recommend channel", or takes the mark back. */
export function setChannelBlocked(userId: string, channelId: string, on: boolean): void {
	setFeedback({ userId, kind: 'channel', targetId: channelId }, on)
}

export function unhideAllVideos(userId: string): void {
	defaultDb.delete(hiddenVideosTable).where(eq(hiddenVideosTable.userId, userId)).run()
}

export function listHiddenVideos(userId: string, db: Db = defaultDb): ListedVideo[] {
	return db
		.select({
			id: hiddenVideosTable.videoId,
			title: videosTable.title,
			channelId: videosTable.channelId,
			channelName: channelsTable.title,
			duration: videosTable.duration,
			addedAt: hiddenVideosTable.createdAt,
		})
		.from(hiddenVideosTable)
		.leftJoin(videosTable, eq(videosTable.id, hiddenVideosTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(eq(hiddenVideosTable.userId, userId))
		.orderBy(desc(hiddenVideosTable.createdAt))
		.all()
}

export function listHiddenChannels(userId: string, db: Db = defaultDb): ListedChannel[] {
	return db
		.select({
			id: hiddenChannelsTable.channelId,
			name: channelsTable.title,
			handle: channelsTable.handle,
			avatarUrl: channelsTable.avatarUrl,
			addedAt: hiddenChannelsTable.createdAt,
		})
		.from(hiddenChannelsTable)
		.leftJoin(channelsTable, eq(channelsTable.id, hiddenChannelsTable.channelId))
		.where(eq(hiddenChannelsTable.userId, userId))
		.orderBy(desc(hiddenChannelsTable.createdAt))
		.all()
}

/** The videos marked "Not interested" (`kind = video`), newest first. */
export function listNotInterestedVideos(userId: string, db: Db = defaultDb): ListedVideo[] {
	return db
		.select({
			id: feedFeedbackTable.targetId,
			title: videosTable.title,
			channelId: videosTable.channelId,
			channelName: channelsTable.title,
			duration: videosTable.duration,
			addedAt: feedFeedbackTable.createdAt,
		})
		.from(feedFeedbackTable)
		.leftJoin(videosTable, eq(videosTable.id, feedFeedbackTable.targetId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(and(eq(feedFeedbackTable.userId, userId), eq(feedFeedbackTable.kind, 'video')))
		.orderBy(desc(feedFeedbackTable.createdAt))
		.all()
}

/** The channels marked "Don't recommend channel" (`kind = channel`), newest first. */
export function listBlockedChannels(userId: string, db: Db = defaultDb): ListedChannel[] {
	return db
		.select({
			id: feedFeedbackTable.targetId,
			name: channelsTable.title,
			handle: channelsTable.handle,
			avatarUrl: channelsTable.avatarUrl,
			addedAt: feedFeedbackTable.createdAt,
		})
		.from(feedFeedbackTable)
		.leftJoin(channelsTable, eq(channelsTable.id, feedFeedbackTable.targetId))
		.where(and(eq(feedFeedbackTable.userId, userId), eq(feedFeedbackTable.kind, 'channel')))
		.orderBy(desc(feedFeedbackTable.createdAt))
		.all()
}

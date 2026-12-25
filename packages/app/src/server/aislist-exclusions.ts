import { and, eq, inArray, notInArray, type SQL } from 'drizzle-orm'

import { config } from './config'
import { db as defaultDb } from './db'
import { aislistChannelsTable } from './db/schema/aislist'
import { feedFeedbackTable } from './db/schema/feed'
import { subscriptionsTable } from './db/schema/library'
import type { LibraryDb as Db } from './db/types'
import type { User } from './user'

type Viewer = Pick<User, 'id'> & { preferences: Pick<User['preferences'], 'hideAiChannels'> }

/*
 * The user's "Don't recommend channel" marks that the AiSList makes redundant, so removing them
 * changes nothing the user sees. That takes a user who hides AiSList channels, and a channel they
 * aren't subscribed to: the mark also keeps a subscription's videos off Home, and the list doesn't.
 */
function redundantMarks(userId: string, db: Db): SQL | undefined {
	const listed = db.select({ id: aislistChannelsTable.channelId }).from(aislistChannelsTable)

	const subscribed = db
		.select({ id: subscriptionsTable.channelId })
		.from(subscriptionsTable)
		.where(eq(subscriptionsTable.userId, userId))

	return and(
		eq(feedFeedbackTable.userId, userId),
		eq(feedFeedbackTable.kind, 'channel'),
		inArray(feedFeedbackTable.targetId, listed),
		notInArray(feedFeedbackTable.targetId, subscribed),
	)
}

/** How many of the user's "Don't recommend channel" marks the AiSList makes redundant. */
export function countRedundantExclusions(user: Viewer, db: Db = defaultDb): number {
	if (!config.aislist || !user.preferences.hideAiChannels) {
		return 0
	}

	return db
		.select({ id: feedFeedbackTable.targetId })
		.from(feedFeedbackTable)
		.where(redundantMarks(user.id, db))
		.all().length
}

/** Removes the marks `countRedundantExclusions` counts, or only the one on `channelId`. */
export function removeRedundantExclusions(
	user: Viewer,
	{ channelId, db = defaultDb }: { channelId?: string; db?: Db } = {},
): void {
	if (!config.aislist || !user.preferences.hideAiChannels) {
		return
	}

	db.delete(feedFeedbackTable)
		.where(
			and(
				redundantMarks(user.id, db),
				channelId === undefined ? undefined : eq(feedFeedbackTable.targetId, channelId),
			),
		)
		.run()
}

import { foreignKey, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { videosTable } from './youtube'

/**
 * Imported YouTube comments, shared by every user. A pure cache: a list is re-imported on demand
 * once it is gone, so everything here is safe to prune (see `prune-cache.ts`).
 */

/** One row per YouTube comment, keyed by YouTube's globally unique comment id. */
export const commentsTable = sqliteTable(
	'comments',
	{
		id: text().primaryKey(),
		videoId: text()
			.notNull()
			.references(() => videosTable.id, { onDelete: 'cascade' }),
		authorId: text().notNull(),
		/** Channel handle without the `@`. */
		authorHandle: text(),
		authorName: text().notNull(),
		/** Google-hosted URL, signed when served. */
		authorImage: text(),
		verified: integer({ mode: 'boolean' }).notNull(),
		authorIsChannelOwner: integer({ mode: 'boolean' }).notNull(),
		sponsorIconUrl: text(),
		/** YouTube's text ("1.2K"); the serializers parse it so output matches a live fetch. */
		likeCount: text().notNull(),
		creatorHeart: text({ mode: 'json' }).$type<{ thumbnail: string; name: string }>(),
		hearted: integer({ mode: 'boolean' }).notNull(),
		isPinned: integer({ mode: 'boolean' }).notNull(),
		content: text().notNull(),
		runs: text({ mode: 'json' })
			.$type<{ text: string; url?: string; startSeconds?: number }[]>()
			.notNull(),
		/** As YouTube sent it, including a trailing " (edited)". */
		publishedText: text().notNull(),
		/** `publishedText` decoded once at import, relative to the fetch, so it stays put between reads. */
		publishedAt: integer({ mode: 'timestamp_ms' }),
		/** YouTube's reply count text. Null with `repliesToken` when the comment has no replies data. */
		replyCount: text(),
		/** YouTube's token for the replies; '' when the first replies came inline. */
		repliesToken: text(),
		fetchedAt: integer({ mode: 'timestamp_ms' }).notNull(),
	},
	(table) => [index('comments_video_id').on(table.videoId)],
)

/**
 * One row per stored list: a video's `top` or `new` comments, or the replies of one comment (`list`
 * is then the parent comment id).
 */
export const commentListsTable = sqliteTable(
	'comment_lists',
	{
		videoId: text()
			.notNull()
			.references(() => videosTable.id, { onDelete: 'cascade' }),
		list: text().notNull(),
		/** The header's count; null on replies lists and when YouTube sent none. */
		commentCount: integer(),
		/** YouTube turned comments off for the video. */
		disabled: integer({ mode: 'boolean' }).notNull().default(false),
		/** YouTube's token for the page after the stored items; null when the list is exhausted. */
		continuation: text(),
		/** How many items are stored. */
		size: integer().notNull(),
		fetchedAt: integer({ mode: 'timestamp_ms' }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.videoId, table.list] }),
		index('comment_lists_fetched_at').on(table.fetchedAt),
	],
)

/** A list's comments in YouTube's order (the top ranking can't be recomputed locally). */
export const commentListItemsTable = sqliteTable(
	'comment_list_items',
	{
		videoId: text().notNull(),
		list: text().notNull(),
		position: integer().notNull(),
		commentId: text()
			.notNull()
			.references(() => commentsTable.id, { onDelete: 'cascade' }),
	},
	(table) => [
		primaryKey({ columns: [table.videoId, table.list, table.position] }),
		foreignKey({
			columns: [table.videoId, table.list],
			foreignColumns: [commentListsTable.videoId, commentListsTable.list],
		}).onDelete('cascade'),
		/* Pruning finds the comments no list references. */
		index('comment_list_items_comment_id').on(table.commentId),
	],
)

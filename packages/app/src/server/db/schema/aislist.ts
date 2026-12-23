import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { usersTable } from './users'

/**
 * Channels on the community AiSList (YouTube channels confirmed to publish AI-generated content),
 * mirrored from `@sousvide/aislist` by a daily job. Recommendations skip these; nothing else does.
 */
export const aislistChannelsTable = sqliteTable('aislist_channels', {
	/** YouTube channel id (`UC…`). */
	channelId: text('channel_id').primaryKey(),
	/** The list's own entry, an `@handle`, when the list gave one. */
	handle: text(),
	syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
})

/**
 * Channels someone here reported to AiSList that aren't on it yet, so nobody reports one twice. The
 * daily sync deletes a report once its channel is listed.
 */
export const aislistReportsTable = sqliteTable('aislist_reports', {
	/** YouTube channel id (`UC…`); no FK, the channel may never be stored. */
	channelId: text('channel_id').primaryKey(),
	/** Who reported it: their "Don't recommend channel" mark goes together with the report. */
	userId: text('user_id')
		.notNull()
		.references(() => usersTable.id, { onDelete: 'cascade' }),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date()),
})

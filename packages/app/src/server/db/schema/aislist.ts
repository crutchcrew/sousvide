import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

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

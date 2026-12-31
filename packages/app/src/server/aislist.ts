import { invariant } from '@crutchcrew/invariant'
import { type AislistChannels, loadAislist } from '@sousvide/aislist'
import { inArray, sql } from 'drizzle-orm'

import { config } from './config'
import { db as defaultDb } from './db'
import { chunks, SQLITE_VAR_LIMIT } from './db/chunks'
import { aislistChannelsTable } from './db/schema/aislist'
import type { Preferences } from './db/schema/users'
import type { LibraryDb as Db } from './db/types'

const CACHE_MS = 10 * 60_000

// The upsert binds three values per row.
const UPSERT_CHUNK = Math.floor(SQLITE_VAR_LIMIT / 3)

export interface AislistSyncResult {
	/** Channels on the stored list after the sync. */
	total: number
	inserted: number
	removed: number
	/** Where the rows came from: the download, or the bundled list when the download failed on an empty table. */
	source: 'download' | 'bundled'
}

interface SyncOptions {
	db?: Db
	fetch?: (url: string, init?: RequestInit) => Promise<Response>
	url?: string
}

let cache = new WeakMap<Db, { ids: Set<string>; loadedAt: number }>()

/** Forgets the cached ids, so the next read goes to the database. */
export function clearAislistCache(): void {
	cache = new WeakMap()
}

/** Makes the table hold exactly `channels`: new channels are added and channels that left are removed. */
function reconcile(db: Db, channels: AislistChannels): Omit<AislistSyncResult, 'source'> {
	const syncedAt = new Date()

	const result = db.transaction((tx) => {
		const stored = new Map(
			tx
				.select({ channelId: aislistChannelsTable.channelId, handle: aislistChannelsTable.handle })
				.from(aislistChannelsTable)
				.all()
				.map((row) => [row.channelId, row.handle]),
		)

		const removed = [...stored.keys()].filter((channelId) => !channels.has(channelId))

		const rows = [...channels].flatMap(([channelId, handle]) =>
			stored.get(channelId) === handle ? [] : [{ channelId, handle, syncedAt }],
		)

		for (const chunk of chunks(rows, UPSERT_CHUNK)) {
			tx.insert(aislistChannelsTable)
				.values(chunk)
				.onConflictDoUpdate({
					target: aislistChannelsTable.channelId,
					set: { handle: sql`excluded.handle`, syncedAt: sql`excluded.synced_at` },
				})
				.run()
		}

		for (const chunk of chunks(removed, SQLITE_VAR_LIMIT)) {
			tx.delete(aislistChannelsTable).where(inArray(aislistChannelsTable.channelId, chunk)).run()
		}

		return {
			total: channels.size,
			inserted: rows.filter((row) => !stored.has(row.channelId)).length,
			removed: removed.length,
		}
	})

	clearAislistCache()

	return result
}

/**
 * Replaces the stored list with the one at `url`. A failed or too short download throws and changes
 * nothing, except while the table is still empty: then the bundled list seeds it, so a fresh instance
 * filters from its first day.
 */
export async function syncAislist({
	db = defaultDb,
	fetch,
	url = config.aislistUrl,
}: SyncOptions = {}): Promise<AislistSyncResult> {
	const empty = db.select().from(aislistChannelsTable).limit(1).all().length === 0
	const load = await loadAislist({ url, fetch, fallback: empty })

	if (load.source === 'bundled') {
		invariant.warn(
			`[aislist] download failed (${load.failure.message}); seeded ${load.channels.size} channels from the bundled list`,
		)
	}

	return { ...reconcile(db, load.channels), source: load.source }
}

/** Options of the readers that leave AiSList channels out of recommendations. */
export interface AislistOptions {
	/** Defaults to true: the instance setting alone decides when no signed-in user is known. */
	hideAiChannels?: boolean
}

/** The user's choice to hide AiSList channels; a visitor without an account gets the instance default. */
export function hidesAiChannels(
	user: { preferences: Pick<Preferences, 'hideAiChannels'> } | null | undefined,
): boolean {
	return user?.preferences.hideAiChannels ?? true
}

/**
 * Channel ids on the stored list, empty when the filter is switched off. The set is read once per
 * ten minutes and after each sync, so callers can test every candidate against it.
 */
export function aislistChannelIds(db: Db = defaultDb): Set<string> {
	if (!config.aislist) {
		return new Set()
	}

	const cached = cache.get(db)

	if (cached !== undefined && Date.now() - cached.loadedAt < CACHE_MS) {
		return cached.ids
	}

	const ids = new Set(
		db
			.select({ channelId: aislistChannelsTable.channelId })
			.from(aislistChannelsTable)
			.all()
			.map((row) => row.channelId),
	)

	cache.set(db, { ids, loadedAt: Date.now() })

	return ids
}

/** Drops the items whose channel is on the list. Keeps `items` itself when nothing matches. */
export function withoutAislistChannels<T>(
	items: T[],
	channelId: (item: T) => string | null,
	db: Db = defaultDb,
): T[] {
	const listed = aislistChannelIds(db)

	if (listed.size === 0) {
		return items
	}

	return items.filter((item) => {
		const id = channelId(item)

		return id === null || !listed.has(id)
	})
}

export function isAislistChannel(channelId: string, db: Db = defaultDb): boolean {
	return aislistChannelIds(db).has(channelId)
}

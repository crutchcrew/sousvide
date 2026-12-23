import { and, asc, eq, isNull } from 'drizzle-orm'
import { strFromU8, unzipSync } from 'fflate'

import { db } from '#/server/db'
import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import type { User } from '#/server/user'
import { seedRank } from '#tests/factories/playlist-video'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './[format]'

const CHANNEL = `UC${'e'.repeat(22)}`

const HIDDEN_CHANNEL = `UC${'h'.repeat(22)}`

interface Entry {
	id: string
	at: number
	progress?: number
	progressAt?: number
}

/** Fills a playlist from the top, whatever the dates of its videos. */
export function fill(playlistId: string, entries: Entry[]): void {
	if (entries.length === 0) {
		return
	}

	db.insert(videosTable)
		.values(entries.map(({ id }) => ({ id })))
		.onConflictDoNothing()
		.run()
	db.insert(playlistVideosTable)
		.values(
			entries.map(({ id, at, progress, progressAt }, index) => ({
				playlistId,
				videoId: id,
				rank: seedRank(entries.length - index),
				addedAt: new Date(at),
				progress,
				progressAt: progressAt === undefined ? null : new Date(progressAt),
			})),
		)
		.run()
}

/** One of everything a library holds, with orders and dates that no default would reproduce. */
export function seed(userId: string): void {
	db.insert(channelsTable)
		.values([
			{ id: CHANNEL, title: 'Export kitchen' },
			{ id: HIDDEN_CHANNEL, title: 'Quiet' },
		])
		.onConflictDoNothing()
		.run()
	db.insert(videosTable)
		.values({ id: 'exportvid01', title: 'Soup “à la\n” 🍲', channelId: CHANNEL, duration: 90 })
		.onConflictDoNothing()
		.run()
	db.insert(subscriptionsTable)
		.values({ userId, channelId: CHANNEL, createdAt: new Date(1001) })
		.run()

	for (const [index, privacy] of (['public', 'unlisted', 'private'] as const).entries()) {
		const { id } = db
			.insert(playlistsTable)
			.values({
				userId,
				title: ` ${privacy} "list" `,
				description: `Line one\nline ${index}`,
				privacy,
				createdAt: new Date(5000 - index),
			})
			.returning({ id: playlistsTable.id })
			.get()

		// A manual order: neither by date nor by id.
		fill(id, [
			{ id: 'exportvid02', at: 200 },
			{ id: 'exportvid01', at: 300 },
			{ id: 'exportvid03', at: 100 },
		])
		db.update(playlistsTable)
			.set({ updatedAt: new Date(9000 + index) })
			.where(eq(playlistsTable.id, id))
			.run()
	}

	db.insert(playlistsTable)
		.values({ userId, title: 'Empty', updatedAt: new Date(8000), createdAt: new Date(7000) })
		.run()

	fill(systemPlaylistId(userId, 'watch_later'), [
		{ id: 'exportvid03', at: 10 },
		{ id: 'exportvid01', at: 20 },
	])
	fill(systemPlaylistId(userId, 'liked'), [
		{ id: 'exportvid01', at: 30 },
		{ id: 'exportvid02', at: 40 },
	])
	// Liked again since: the rating is newer than the playlist entry.
	db.update(videoRatingsTable)
		.set({ ratedAt: new Date(35) })
		.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.videoId, 'exportvid01')))
		.run()
	fill(systemPlaylistId(userId, 'history'), [
		{ id: 'exportvid01', at: 70, progress: 45.25, progressAt: 65 },
		{ id: 'exportvid02', at: 60, progressAt: 61 },
		{ id: 'exportvid03', at: 50, progress: 12 },
		{ id: 'exportvid04', at: 40 },
	])
	db.insert(videoRatingsTable)
		.values({ userId, videoId: 'exportvid03', value: -1, ratedAt: new Date(77) })
		.run()
	db.insert(hiddenChannelsTable)
		.values({ userId, channelId: HIDDEN_CHANNEL, createdAt: new Date(88) })
		.run()
	db.insert(hiddenVideosTable)
		.values({ userId, videoId: 'exportvid04', createdAt: new Date(99) })
		.run()
}

function entriesOf(playlistId: string) {
	return db
		.select({
			videoId: playlistVideosTable.videoId,
			addedAt: playlistVideosTable.addedAt,
			progress: playlistVideosTable.progress,
			progressAt: playlistVideosTable.progressAt,
		})
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
}

/** A user's whole library as stored, without the ids that differ between two accounts. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the queries below are the type; specs only compare the results
export function stored(userId: string) {
	return {
		subscriptions: db
			.select({ id: subscriptionsTable.channelId, at: subscriptionsTable.createdAt })
			.from(subscriptionsTable)
			.where(eq(subscriptionsTable.userId, userId))
			.all(),
		playlists: db
			.select()
			.from(playlistsTable)
			.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
			.orderBy(asc(playlistsTable.createdAt))
			.all()
			.map(({ id, title, description, privacy, createdAt, updatedAt }) => ({
				title,
				description,
				privacy,
				createdAt,
				updatedAt,
				videos: entriesOf(id),
			})),
		watchLater: entriesOf(systemPlaylistId(userId, 'watch_later')),
		liked: entriesOf(systemPlaylistId(userId, 'liked')),
		history: entriesOf(systemPlaylistId(userId, 'history')),
		ratings: db
			.select({
				id: videoRatingsTable.videoId,
				value: videoRatingsTable.value,
				at: videoRatingsTable.ratedAt,
			})
			.from(videoRatingsTable)
			.where(eq(videoRatingsTable.userId, userId))
			.orderBy(asc(videoRatingsTable.videoId))
			.all(),
		hiddenChannels: db
			.select({ id: hiddenChannelsTable.channelId, at: hiddenChannelsTable.createdAt })
			.from(hiddenChannelsTable)
			.where(eq(hiddenChannelsTable.userId, userId))
			.all(),
		hiddenVideos: db
			.select({ id: hiddenVideosTable.videoId, at: hiddenVideosTable.createdAt })
			.from(hiddenVideosTable)
			.where(eq(hiddenVideosTable.userId, userId))
			.all(),
	}
}

/** Downloads the user's library in a format; `types` is the comma-separated query. */
export async function exported(user: User, format: string, types?: string): Promise<Response> {
	const query = types === undefined ? '' : `?types=${types}`
	const request = new Request(`http://localhost/api/exports/${format}${query}`)

	// oxlint-disable-next-line eslint/new-cap -- Astro names HTTP method handlers in uppercase
	const response = await GET(apiContextStub(request, { params: { format }, locals: { user } }))

	return response
}

/** The files of an export that is a ZIP, as text by path. */
export async function exportedFiles(
	...request: Parameters<typeof exported>
): Promise<Partial<Record<string, string>>> {
	const response = await exported(...request)
	const files = unzipSync(await response.bytes())

	return Object.fromEntries(Object.entries(files).map(([name, file]) => [name, strFromU8(file)]))
}
